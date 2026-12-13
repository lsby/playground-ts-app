import { 项目标识 } from '../../../app/meta-info'
import { 升级阶段 } from '../../../model/offline-version/offline-version'
import { 创建元素 } from '../../global/tools/create-element'
import { 格式化文件大小 } from '../../global/tools/format-file-size'
import { 升级意图存储键, 升级意图模式, 安装进度模式, 安装进度频道名 } from '../offline-protocol'
import { 创建按钮, 创建次要按钮, 创建段落, 创建页面容器 } from './shell-ui'
import { 升级参数, 升级结果, 运行升级 } from './upgrade-flow'

// 升级页 (外壳页面, 不依赖任何业务版本). 由业务页面通过 离线管理器.升级 跳转而来, 地址参数: to=<版本>&empty=<0|1>.
// 只接受业务页面写入 sessionStorage 的一次性意图, 防止别人构造链接直接触发升级

let 容器 = 创建页面容器('升级应用')
let 状态文字 = 创建段落('正在准备升级...')
状态文字.style.whiteSpace = 'pre-wrap'
let 进度条 = 创建元素('progress', { max: 1, value: 0, style: { width: '100%', display: 'none' } })
let 操作区 = 创建元素('div', { style: { marginTop: 'var(--间距-4)' } })
容器.append(状态文字, 进度条, 操作区)

let 阶段说明: Record<升级阶段 | '检查中', string> = {
  检查中: '正在检查升级条件...',
  下载中: '正在下载新版本...',
  已下载: '新版本已下载, 正在等待其他页面退出...',
  独占中: '正在复制数据并预演迁移 (请不要关闭本页面)...',
  已备份: '数据已复制, 正在执行数据库迁移...',
  已迁移: '迁移完成, 正在启动新版本进行自检...',
  验证中: '自检通过, 正在提交升级...',
  已提交: '升级完成, 正在跳转...',
}

let 返回路径: string | undefined

function 回到应用(): void {
  let 根 = new URL('.', location.href).href
  if (返回路径 !== undefined) {
    let 目标 = new URL(返回路径, 根)
    if (目标.origin === location.origin && 目标.href.startsWith(根)) {
      location.replace(目标.href)
      return
    }
  }
  location.replace(根)
}

function 显示状态(文字: string, 出错: boolean): void {
  状态文字.textContent = 文字
  状态文字.style.color = 出错 ? 'var(--错误前景)' : 'var(--文字颜色)'
}

function 读取意图(): 升级参数 | undefined {
  let 原始 = sessionStorage.getItem(升级意图存储键)
  // 读取一次就删除, 刷新页面不会重复触发
  sessionStorage.removeItem(升级意图存储键)
  if (原始 === null) return undefined
  let 解析 = 升级意图模式.safeParse(JSON.parse(原始))
  if (解析.success === false || Date.now() - 解析.data.at > 5 * 60 * 1000) return undefined
  let 参数 = new URLSearchParams(location.search)
  if (参数.get('to') !== 解析.data.to || 参数.get('empty') !== (解析.data.empty ? '1' : '0')) return undefined
  返回路径 = 解析.data.returnTo
  return { 目标版本: 解析.data.to, 空数据库: 解析.data.empty }
}

function 重新发起(参数: 升级参数): void {
  sessionStorage.setItem(
    升级意图存储键,
    JSON.stringify({
      to: 参数.目标版本,
      empty: 参数.空数据库,
      at: Date.now(),
      ...(返回路径 !== undefined ? { returnTo: 返回路径 } : {}),
    }),
  )
  let 地址 = new URL(location.href)
  地址.searchParams.set('to', 参数.目标版本)
  地址.searchParams.set('empty', 参数.空数据库 ? '1' : '0')
  location.replace(地址)
}

function 显示结果(结果: 升级结果, 参数: 升级参数): void {
  进度条.style.display = 'none'
  switch (结果.结果) {
    case '成功':
      显示状态('升级完成, 正在跳转...', false)
      回到应用()
      return
    case '被占用':
      显示状态('另一个升级正在进行, 请等它完成后再试.', true)
      操作区.replaceChildren(创建按钮('返回应用', 回到应用))
      return
    case '拒绝':
      显示状态(`无法升级: ${结果.说明}`, true)
      操作区.replaceChildren(创建按钮('返回应用', 回到应用))
      return
    case '失败':
      break
  }
  switch (结果.类型) {
    case '临时性':
      if (结果.被其他页面挡住 === true) {
        // 重试 = 与 "用空数据库升级" 一样由本页重新写入一次性意图再重载: 意图只能由本页在用户点击后写入, 外部链接触发不了. 已下载的版本已保留, 不会重新下载
        显示状态(`升级没有完成: ${结果.说明}`, true)
        操作区.replaceChildren(
          创建按钮('重试', () => 重新发起(参数)),
          创建次要按钮('返回应用', 回到应用),
        )
        return
      }
      显示状态(`升级没有完成: ${结果.说明}\n请关掉所有页面、重启浏览器后重试. 当前版本和数据没有受到影响.`, true)
      操作区.replaceChildren(创建按钮('返回应用', 回到应用))
      return
    case '必然性': {
      显示状态(
        `数据与新版本不兼容: ${结果.说明}\n当前版本和数据已完整保留. 可以继续使用当前版本等待修复版本, 或用空数据库启动新版本 (旧版本和旧数据仍然保留).`,
        true,
      )
      let 按钮 = [创建按钮('继续使用当前版本', 回到应用)]
      if (参数.空数据库 === false) 按钮.push(创建按钮('用空数据库升级', () => 重新发起({ ...参数, 空数据库: true })))
      操作区.replaceChildren(...按钮)
      return
    }
  }
}

async function 启动(): Promise<void> {
  if ('serviceWorker' in navigator === false || navigator.serviceWorker.controller === null)
    throw new Error('本页面没有被离线启动器控制, 无法升级')
  let 参数 = 读取意图()
  if (参数 === undefined) {
    显示状态('请从应用内发起升级.', true)
    操作区.replaceChildren(创建按钮('返回应用', 回到应用))
    return
  }
  if (参数.空数据库 === true)
    状态文字.after(创建段落('本次升级使用空数据库: 新版本不带任何旧数据, 旧版本和旧数据仍会保留.', true))

  let 频道 = new BroadcastChannel(安装进度频道名)
  频道.onmessage = (事件: MessageEvent<unknown>): void => {
    let 进度 = 安装进度模式.parse(事件.data)
    if (进度.type !== '进度' || 进度.phase !== '下载文件') return
    进度条.style.display = 'block'
    进度条.value = 进度.totalBytes === 0 ? 0 : 进度.doneBytes / 进度.totalBytes
    显示状态(
      `正在下载新版本 (${进度.doneFiles}/${进度.totalFiles}, ${格式化文件大小(进度.doneBytes)}/${格式化文件大小(进度.totalBytes)})`,
      false,
    )
  }
  let 结果 = await 运行升级(参数, (阶段) => 显示状态(阶段说明[阶段], false))
  频道.close()
  显示结果(结果, 参数)
}

启动().catch((错误: unknown) => {
  显示状态(`升级页异常: ${错误 instanceof Error ? 错误.message : String(错误)}`, true)
  操作区.replaceChildren(创建按钮('返回应用', 回到应用))
  console.error(项目标识, '升级页异常', 错误)
})
