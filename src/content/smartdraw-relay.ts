// SmartDraw relay content script
//
// 运行在 SmartDraw 网页应用 (https://smart-draw.weijordan.cn/* 或本地开发地址) 上的
// ISOLATED world 内容脚本。当用户在 SmartExtract 侧边栏点击「发送字幕」时，
// background 会把字幕数据暂存到 chrome.storage.local（键名 nexusdraw_pending_transcript），
// 然后打开 SmartDraw 页面。本脚本读取该暂存并通过 window.postMessage 把字幕交付给
// SmartDraw 网页应用，使用与 NexusDraw 扩展完全相同的契约（channel/type/payload）。
//
// 契约：
//   channel: 'nexusdraw-platform-link'
//   type:    'transcript'
//   payload: { transcriptText, sourceTitle, sourceUrl }
//
// SmartDraw 网页应用的 useExtensionBridge hook 会校验该契约并接收字幕。
// 本脚本只携带字幕文本 + 视频元信息，绝不传递任何 Cookie / 凭据。

(function () {
  "use strict";

  // 与 NexusDraw 扩展保持一致的契约常量（手动同步，扩展之间不能 import）
  const CHANNEL = "nexusdraw-platform-link";
  const TYPE_PING = "ping";
  const TYPE_PONG = "pong";
  const TYPE_TRANSCRIPT = "transcript";
  const TYPE_TRANSCRIPT_ACK = "transcript-ack";
  const STORAGE_KEY = "nexusdraw_pending_transcript";
  const VERSION = "0.1.0";

  // 暂存的字幕，在 web app 证明其监听器已就绪前保存在内存中。
  // web app 路由懒加载，一次性「加载即交付」会与 React mount 竞态并静默丢失消息，
  // 因此采用重试：加载时交付、每次收到 ping 时交付（ping 证明 useExtensionBridge 已注册）、
  // 以及一个有界定时器重试——直到 web app 回 ack 为止。
  let pendingTranscript: any = null;
  let delivered = false;

  window.addEventListener("message", function (event) {
    if (event.source !== window) return;
    const data = event.data as any;
    if (!data || data.channel !== CHANNEL) return;
    if (data.type === TYPE_PING) {
      window.postMessage(
        { channel: CHANNEL, type: TYPE_PONG, version: VERSION },
        window.location.origin
      );
      if (pendingTranscript && !delivered) {
        deliverTranscript(pendingTranscript);
        delivered = true;
      }
      return;
    }
    // web app 回 ack，停止重试
    if (data.type === TYPE_TRANSCRIPT_ACK) {
      delivered = true;
    }
  });

  // 有界重试：web app 仅在 mount 时 ping 一次。如果暂存读取在 ping 之后才 resolve，
  // 加载交付和 ping 交付都会失败，所以再重发几次直到 web app ack。重复交付是安全的：
  // 摄入逻辑只设置输入文本并按需去重。
  function startDeliveryRetries() {
    let attempts = 0;
    const maxAttempts = 12;
    const timer = setInterval(function () {
      attempts += 1;
      if (delivered || !pendingTranscript || attempts > maxAttempts) {
        clearInterval(timer);
        return;
      }
      deliverTranscript(pendingTranscript);
    }, 200);
  }

  function deliverTranscript(payload: any) {
    window.postMessage(
      {
        channel: CHANNEL,
        type: TYPE_TRANSCRIPT,
        payload: {
          transcriptText: payload.transcriptText,
          sourceTitle: payload.sourceTitle || "",
          sourceUrl: payload.sourceUrl || "",
        },
      },
      window.location.origin
    );
  }

  function signalDegrade(reason: string) {
    // 导航提示，刻意不纳入字幕契约。
    try {
      window.location.hash = "nexusdraw-degrade=" + encodeURIComponent(reason || "no-transcript");
    } catch (e) {
      /* ignore */
    }
  }

  // 消费 background 留下的一次性暂存。
  function consumePending() {
    if (!chrome || !chrome.storage || !chrome.storage.local) return;
    chrome.storage.local.get(STORAGE_KEY, function (items) {
      const pending = items && items[STORAGE_KEY];
      if (!pending) return;
      // 立即清空暂存，避免刷新后重复交付；但保留内存副本：
      // web app 监听器可能尚未 mount，因此 ping handler 和有界重试会在
      // web app 证明其已就绪后再次交付。
      chrome.storage.local.remove(STORAGE_KEY, function () {
        if (pending.degrade) {
          signalDegrade(pending.degrade);
        } else if (pending.transcriptText && String(pending.transcriptText).trim()) {
          pendingTranscript = pending;
          deliverTranscript(pending);
          startDeliveryRetries();
        }
      });
    });
  }

  if (document.readyState === "complete" || document.readyState === "interactive") {
    consumePending();
  } else {
    document.addEventListener("DOMContentLoaded", consumePending);
  }
})();
