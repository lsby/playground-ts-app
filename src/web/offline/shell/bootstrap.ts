import { 创建元素 } from '../../global/tools/create-element'
import { 格式化文件大小 } from '../../global/tools/format-file-size'
import { 请求启动器 } from '../offline-channel'
import { 安装进度, 安装进度模式, 安装进度频道名 } from '../offline-protocol'
import { 创建按钮, 创建段落, 创建页面容器 } from './shell-ui'

// 外壳引导页: 未安装时注册启动器并安装首个版本, 完成后跳转当前版本.
// 已安装时请求会被启动器直接重定向, 通常不会进入这里

let 容器 = 创建页面容器('正在准备离线应用')
let 状态文字 = 创建段落('正在注册启动器...')
let 进度条 = 创建元素('progress', { max: 1, value: 0, style: { width: '100%', display: 'none' } })
let 前台提示 = 创建段落('安装期间请保持此页面在前台, 切到其他标签页或 App 可能会暂停安装.', true)
前台提示.style.display = 'none'
let 操作区 = 创建元素('div', { style: { marginTop: 'var(--间距-4)' } })
容器.append(状态文字, 进度条, 前台提示, 操作区)

function 显示进度(进度: 安装进度): void {
  switch (进度.type) {
    case '进度': {
      进度条.style.display = 'block'
      switch (进度.phase) {
        case '验证签名':
          状态文字.textContent = '正在验证版本签名...'
          break
        case '检查空间':
          状态文字.textContent = '正在检查存储空间...'
          break
        case '下载文件':
          状态文字.textContent = `正在下载 (${进度.doneFiles}/${进度.totalFiles}, ${格式化文件大小(进度.doneBytes)}/${格式化文件大小(进度.totalBytes)})`
          进度条.value = 进度.totalBytes === 0 ? 0 : 进度.doneBytes / 进度.totalBytes
          break
        case '写入记录':
          状态文字.textContent = '正在写入安装记录...'
          进度条.value = 1
          break
      }
      break
    }
    case '完成':
      状态文字.textContent = `安装完成: ${进度.version}`
      前台提示.style.display = 'none'
      break
    case '失败':
      break
  }
}

function 显示失败(原因: string, 重试: () => void): void {
  进度条.style.display = 'none'
  前台提示.style.display = 'none'
  状态文字.textContent = `安装失败: ${原因}`
  状态文字.style.color = 'var(--错误前景)'
  操作区.replaceChildren(创建按钮('重试', 重试))
}

async function 申请持久存储并跳转(目标: string): Promise<void> {
  前台提示.style.display = 'none'
  let 已授予 = await navigator.storage.persist()
  if (已授予 === true) {
    location.replace(目标)
    return
  }
  状态文字.textContent = '安装完成. 浏览器未授予持久存储, 空间紧张时可能清除数据, 请定期导出备份.'
  操作区.replaceChildren(创建按钮('继续', () => location.replace(目标)))
}

async function 安装(启动器: ServiceWorker, 目标: string): Promise<void> {
  操作区.replaceChildren()
  状态文字.style.color = 'var(--文字颜色)'
  状态文字.textContent = '正在连接启动器...'
  前台提示.style.display = ''
  try {
    let 响应 = await 请求启动器(启动器, { type: '首次安装' }, undefined)
    switch (响应.kind) {
      case '安装完成':
        await 申请持久存储并跳转(目标)
        return
      case '失败':
        显示失败(响应.error, () => void 安装(启动器, 目标))
        return
      case '状态':
      case '升级下载完成':
      case '无响应页面':
      case '已处理':
        显示失败('启动器返回了意外的响应', () => void 安装(启动器, 目标))
        return
    }
  } catch (错误) {
    显示失败(错误 instanceof Error ? 错误.message : String(错误), () => void 安装(启动器, 目标))
  }
}

async function 启动(): Promise<void> {
  if ('serviceWorker' in navigator === false) throw new Error('当前浏览器不支持 Service Worker, 无法使用离线应用')
  let 作用域 = new URL('.', location.href).href
  let 频道 = new BroadcastChannel(安装进度频道名)
  频道.onmessage = (事件: MessageEvent<unknown>): void => 显示进度(安装进度模式.parse(事件.data))

  let 注册 = await navigator.serviceWorker.register(new URL('../launcher/sw.ts', import.meta.url), {
    type: 'module',
    scope: 作用域,
  })
  await navigator.serviceWorker.ready
  let 启动器 = 注册.active
  if (启动器 === null) throw new Error('启动器注册后没有进入激活状态')

  let 状态 = await 请求启动器(启动器, { type: '查询状态' }, 10000)
  if (状态.kind === '状态' && 状态.installed === true) {
    location.replace(作用域)
    return
  }
  await 安装(启动器, 作用域)
}

启动().catch((错误: unknown) => {
  显示失败(错误 instanceof Error ? 错误.message : String(错误), () => location.reload())
})
