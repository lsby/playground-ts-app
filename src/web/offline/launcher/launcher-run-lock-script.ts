import { 项目标识 } from '../../../app/meta-info'
import { 框架库名称, 框架库表名, 框架库键 } from '../../../model/offline-version/offline-version'
import { 升级频道名, 校验查询参数名, 运行锁名, 运行锁控制句柄名, 页面探测消息类型 } from '../offline-protocol'

// 运行锁引导脚本: 注入到业务版本 HTML 的最前面, 先于任何业务脚本执行. 不依赖业务代码, 原生 JS.
// 它以 shared 模式取得运行锁, 并把控制句柄 (ready / takeOver) 挂在 window 上; 离线管理器初始化时调用 takeOver 接管.
// 本地接口要等 ready (取得锁并核对过页面版本) 后才放行. 接管之前它自己响应升级消息: 请退出 -> 释放锁并重新排队; 升级取消 -> 重新排队; 版本已切换 -> 刷新.
// 每次取得共享锁都要核对页面版本 (从地址解析) 与当前指针, 不一致就刷新, 业务脚本此时还没有机会写旧版本的数据库.
// 校验模式 (升级页里的隐藏 iframe, 地址带 offline-verify) 不取运行锁
let 运行锁脚本模板 = `(function () {
  var lockName = __LOCK_NAME__;
  var channelName = __CHANNEL_NAME__;
  var dbName = __DB_NAME__;
  var storeName = __STORE_NAME__;
  var pointerKey = __POINTER_KEY__;
  var verifyParam = __VERIFY_PARAM__;
  var handleName = __HANDLE_NAME__;
  var requeueDelayMs = 200;
  var queueRefreshMs = 15000;
  var match = /\\/v\\/(\\d+\\.\\d+\\.\\d+)\\//.exec(location.pathname);
  if (!match || !navigator.locks || typeof BroadcastChannel === 'undefined') return;
  if (new URLSearchParams(location.search).has(verifyParam)) return;
  var pageVersion = match[1];
  var held = false;
  var takenOver = false;
  var releaseHeld = null;
  var queue = null;
  var queueTimer = 0;
  var readyResolve = null;
  var ready = new Promise(function (resolve) {
    readyResolve = resolve;
  });
  var channel = new BroadcastChannel(channelName);

  function readPointerVersion() {
    return new Promise(function (resolve) {
      var request;
      try {
        request = indexedDB.open(dbName);
      } catch (error) {
        console.error('offline run lock: cannot open framework db', error);
        resolve(null);
        return;
      }
      request.onupgradeneeded = function () {
        request.transaction.abort();
      };
      request.onerror = function () {
        resolve(null);
      };
      request.onsuccess = function () {
        var db = request.result;
        try {
          var get = db.transaction(storeName, 'readonly').objectStore(storeName).get(pointerKey);
          get.onsuccess = function () {
            db.close();
            resolve(get.result && get.result.version ? get.result.version : null);
          };
          get.onerror = function () {
            db.close();
            resolve(null);
          };
        } catch (error) {
          db.close();
          console.error('offline run lock: cannot read pointer', error);
          resolve(null);
        }
      };
    });
  }

  function onAcquired() {
    readPointerVersion().then(function (version) {
      if (takenOver) return;
      if (version !== null && version !== pageVersion) {
        location.reload();
        return;
      }
      readyResolve();
    });
  }

  function requestLock(onlyIfAvailable) {
    if (takenOver) return;
    var options;
    if (onlyIfAvailable) {
      options = { mode: 'shared', ifAvailable: true };
    } else {
      var controller = new AbortController();
      queue = controller;
      queueTimer = setTimeout(function () {
        controller.abort();
      }, queueRefreshMs);
      options = { mode: 'shared', signal: controller.signal };
    }
    navigator.locks
      .request(lockName, options, function (lock) {
        clearTimeout(queueTimer);
        queue = null;
        if (lock === null) {
          requestLock(false);
          return undefined;
        }
        if (takenOver) return undefined;
        held = true;
        onAcquired();
        return new Promise(function (resolve) {
          releaseHeld = function () {
            held = false;
            releaseHeld = null;
            resolve();
          };
        });
      })
      .catch(function (error) {
        clearTimeout(queueTimer);
        queue = null;
        if (error && error.name === 'AbortError') {
          requestLock(false);
          return;
        }
        console.error('offline run lock: request failed', error);
      });
  }

  channel.onmessage = function (event) {
    if (takenOver) return;
    var message = event.data;
    if (!message || typeof message !== 'object') return;
    if (message.type === '请退出') {
      if (!held || !releaseHeld) return;
      releaseHeld();
      setTimeout(function () {
        requestLock(false);
      }, requeueDelayMs);
    } else if (message.type === '升级取消') {
      if (queue) queue.abort();
    } else if (message.type === '版本已切换') {
      location.reload();
    }
  };

  // 启动器探测页面是否存活 (独占超时后用来找出被冻结的页面): 收到探测就在附带的端口上回复. 被浏览器冻结或卡死的页面不会回复
  if (navigator.serviceWorker) {
    navigator.serviceWorker.addEventListener('message', function (event) {
      var data = event.data;
      if (data && data.type === __PROBE_TYPE__ && event.ports && event.ports[0]) event.ports[0].postMessage('ok');
    });
  }

  window[handleName] = {
    ready: ready,
    takeOver: function () {
      takenOver = true;
      try {
        channel.close();
      } catch (error) {
        console.error('offline run lock: close channel failed', error);
      }
      if (queue) queue.abort();
      // 已经持有锁时本地接口可以放行 (页面版本由接管方随后核对); 还在排队 (升级进行中) 时保持等待, 由接管方取得锁并核对后调用 markReady
      if (held) readyResolve();
      return {
        held: held,
        release: function () {
          if (releaseHeld) releaseHeld();
        },
        markReady: function () {
          readyResolve();
        }
      };
    }
  };
  requestLock(true);
})();`

export function 生成运行锁脚本(): string {
  return 运行锁脚本模板
    .replace('__LOCK_NAME__', () => JSON.stringify(运行锁名))
    .replace('__CHANNEL_NAME__', () => JSON.stringify(升级频道名))
    .replace('__DB_NAME__', () => JSON.stringify(框架库名称(项目标识)))
    .replace('__STORE_NAME__', () => JSON.stringify(框架库表名.键值))
    .replace('__POINTER_KEY__', () => JSON.stringify(框架库键.当前指针))
    .replace('__VERIFY_PARAM__', () => JSON.stringify(校验查询参数名))
    .replace('__HANDLE_NAME__', () => JSON.stringify(运行锁控制句柄名))
    .replace('__PROBE_TYPE__', () => JSON.stringify(页面探测消息类型))
}
