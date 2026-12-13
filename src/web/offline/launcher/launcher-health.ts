import { 启动成功事件名 } from '../offline-protocol'
import { 生成运行锁脚本 } from './launcher-run-lock-script'

// 健康提示脚本 (同时负责注入运行锁引导脚本, 见 launcher-run-lock-script.ts): 注入到返回给导航请求的业务版本 HTML 开头. 不依赖任何业务代码, 原生 JS.
// __RECOVERY_URL__ 与 __EVENT_NAME__ 在生成时替换. 脚本里的非 ASCII 字符会转成 \uXXXX, 避免字符集问题
let 健康脚本模板 = `(function () {
  var recoveryUrl = __RECOVERY_URL__;
  var eventName = __EVENT_NAME__;
  var firstWaitMs = 10000;
  var nextWaitMs = 30000;
  var started = false;
  var host = null;
  var timer = 0;

  function closeBox() {
    if (host !== null) {
      host.remove();
      host = null;
    }
  }

  function reportTimeout(waitedMs) {
    try {
      var controller = navigator.serviceWorker && navigator.serviceWorker.controller;
      if (controller) {
        controller.postMessage({
          type: '记录运行日志',
          level: 'warn',
          source: '页面',
          message: '应用启动超过 ' + waitedMs / 1000 + ' 秒仍未报告启动成功: ' + location.pathname
        });
      }
    } catch (error) {
      console.error('offline health report failed', error);
    }
  }

  function button(text, primary, onClick) {
    var element = document.createElement('button');
    element.type = 'button';
    element.textContent = text;
    element.style.cssText =
      'font: inherit; padding: 8px 16px; border-radius: 6px; cursor: pointer; border: 1px solid #409eff;' +
      (primary ? 'background: #409eff; color: #fff;' : 'background: #fff; color: #1f2937;');
    element.addEventListener('click', onClick);
    return element;
  }

  function showBox() {
    if (started || host !== null || !document.documentElement) return;
    host = document.createElement('div');
    var root = host.attachShadow({ mode: 'open' });
    var overlay = document.createElement('div');
    overlay.style.cssText =
      'position: fixed; inset: 0; z-index: 2147483647; display: flex; align-items: center; justify-content: center;' +
      'background: rgba(0, 0, 0, 0.45); font: 14px/1.6 system-ui, sans-serif;';
    var box = document.createElement('div');
    box.setAttribute('role', 'alertdialog');
    box.style.cssText =
      'max-width: 360px; margin: 16px; padding: 24px; border-radius: 12px; background: #fff; color: #1f2937;' +
      'box-shadow: 0 18px 48px rgba(15, 23, 42, 0.22);';
    var title = document.createElement('div');
    title.textContent = '应用启动时间较长';
    title.style.cssText = 'font-size: 18px; font-weight: 600; margin-bottom: 8px;';
    var body = document.createElement('div');
    body.textContent = '应用还没有完成启动. 可以继续等待, 或进入恢复页查看版本并处理问题. 在恢复页里可以导出诊断包, 发给开发者排查.';
    body.style.cssText = 'margin-bottom: 16px; color: #4b5563;';
    var actions = document.createElement('div');
    actions.style.cssText = 'display: flex; gap: 8px; justify-content: flex-end;';
    actions.appendChild(
      button('继续等待', false, function () {
        closeBox();
        arm(nextWaitMs);
      })
    );
    actions.appendChild(
      button('进入恢复页', true, function () {
        location.href = recoveryUrl;
      })
    );
    box.appendChild(title);
    box.appendChild(body);
    box.appendChild(actions);
    overlay.appendChild(box);
    root.appendChild(overlay);
    document.documentElement.appendChild(host);
  }

  function arm(waitMs) {
    clearTimeout(timer);
    timer = setTimeout(function () {
      if (started) return;
      reportTimeout(waitMs);
      showBox();
    }, waitMs);
  }

  window.addEventListener(eventName, function () {
    started = true;
    clearTimeout(timer);
    closeBox();
  });
  arm(firstWaitMs);
})();`

function 转为ASCII(文本: string): string {
  return 文本.replace(/[^\x00-\x7f]/gu, (字符) => `\\u${字符.charCodeAt(0).toString(16).padStart(4, '0')}`)
}

export function 生成健康脚本(恢复页地址: string): string {
  return 转为ASCII(
    健康脚本模板
      .replace('__RECOVERY_URL__', () => JSON.stringify(恢复页地址))
      .replace('__EVENT_NAME__', () => JSON.stringify(启动成功事件名)),
  )
}

/**
 * 在 <head> 开头注入健康脚本; 压缩后的 HTML 可能会同时省略 <head> 和 <html>, 此时依次回退到 <html> 或 <!DOCTYPE> 之后.
 * 若紧跟 <meta charset> 则放在其后, 保证字符集声明仍在文档前部
 */
export function 注入健康脚本(html: string, 恢复页地址: string): string | undefined {
  let 头部 = /<head(?:\s[^>]*)?>/iu.exec(html) ?? /<html(?:\s[^>]*)?>/iu.exec(html) ?? /<!doctype\s[^>]*>/iu.exec(html)
  if (头部 === null) return undefined
  let 插入位置 = 头部.index + 头部[0].length
  let 字符集 = /^\s*<meta\s+charset=[^>]*>/iu.exec(html.slice(插入位置))
  if (字符集 !== null) 插入位置 += 字符集[0].length
  // 运行锁引导脚本在前: 它必须先于健康脚本和任何业务脚本执行
  let 脚本 = `<script>${转为ASCII(生成运行锁脚本())}</script><script>${生成健康脚本(恢复页地址)}</script>`
  return html.slice(0, 插入位置) + 脚本 + html.slice(插入位置)
}
