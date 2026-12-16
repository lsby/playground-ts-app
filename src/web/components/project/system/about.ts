import { version } from '../../../../app/meta-info'
import { 获得环境变量 } from '../../../../global/env/env'
import { 组件基类 } from '../../../base/base'
import { 显示对话框, 显示确认对话框 } from '../../../global/manager/dialog-manager'
import {
  探测默认平台,
  独立平台列表,
  离线管理器,
  type 独立程序平台,
  type 离线状态,
} from '../../../global/manager/offline-manager'
import { 浮层管理器, type 浮层句柄 } from '../../../global/manager/overlay-manager'
import { 成功提示, 错误提示 } from '../../../global/manager/toast-manager'
import { 创建元素 } from '../../../global/tools/create-element'
import { 主要按钮, 普通按钮 } from '../../general/base/base-button'
import { 复选框 } from '../../general/form/form-checkbox'
import { 普通下拉框 } from '../../general/form/form-select'
import { 创建系统页面框架, 创建设置卡片 } from './settings-shared'

type 发出事件类型 = {}
type 监听事件类型 = {}

export class 关于组件 extends 组件基类<发出事件类型, 监听事件类型> {
  static {
    this.注册组件('lsby-about', this)
  }

  protected override async 当加载时(): Promise<void> {
    this.获得宿主样式().display = 'block'
    this.获得宿主样式().height = '100%'
    this.获得宿主样式().width = '100%'

    let { 样式元素, 根容器, 内容容器 } = 创建系统页面框架({ 标题: '关于本应用', 副标题: '应用版本与当前运行环境信息' })

    let 环境目标 = 获得环境变量().BUILD_TARGET
    let 键值列表: { 键: string; 值: string }[] = [
      { 键: '软件版本', 值: version },
      { 键: '构建目标', 值: 环境目标 },
      { 键: '数据引擎', 值: 'Prisma + Kysely (SQLite)' },
      { 键: '接口协议', 值: '@lsby/net-core' },
    ]

    let 键值容器 = 创建元素('div', { style: { display: 'flex', flexDirection: 'column' } })
    for (let [下标, 项] of 键值列表.entries()) {
      键值容器.append(
        创建元素('div', {
          style: {
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: '16px',
            padding: '10px 0',
            borderBottom: 下标 < 键值列表.length - 1 ? '1px solid var(--边框颜色)' : 'none',
            fontSize: '13.5px',
          },
          children: [
            创建元素('span', { textContent: 项.键, style: { color: 'var(--次要文字颜色)' } }),
            创建元素('span', {
              textContent: 项.值,
              style: {
                fontWeight: '600',
                fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
                fontSize: '13px',
                color: 'var(--文字颜色)',
              },
            }),
          ],
        }),
      )
    }

    内容容器.append(创建设置卡片({ 标题: '运行与构建信息', 内容: 键值容器 }))

    let 离线卡片 = await this.构建离线版本卡片()
    if (离线卡片 !== undefined) 内容容器.append(离线卡片)

    this.shadow.replaceChildren(样式元素, 根容器)
  }

  private async 构建离线版本卡片(): Promise<HTMLElement | undefined> {
    let 环境目标 = 获得环境变量().BUILD_TARGET
    let 状态: 离线状态 = await 离线管理器.查询状态()

    if (状态.启用 === false) {
      if (环境目标 !== 'pure-frontend') return undefined
      let 说明 = 创建元素('div', {
        textContent:
          '当前页面未处于离线启动器控制下（开发模式或普通静态访问）。仅在启用离线框架的发布站点中提供离线安装、更新与回退功能。',
        style: { fontSize: '13px', color: 'var(--次要文字颜色)', lineHeight: '1.6' },
      })
      return 创建设置卡片({ 标题: '离线版本与维护', 内容: 说明 })
    }

    let [存储占用, 上次失败, 版本与槽] = await Promise.all([
      离线管理器.查询存储占用().catch((): undefined => undefined),
      离线管理器.读取上次失败原因().catch((): undefined => undefined),
      离线管理器.列出版本与槽().catch((): undefined => undefined),
    ])

    let 信息列表 = 创建元素('div', { style: { display: 'flex', flexDirection: 'column', gap: '8px' } })
    let 详情条目: { 键: string; 值: string }[] = [
      { 键: '当前离线版本', 值: 状态.已安装 === true ? 状态.当前版本 : '尚未安装' },
      { 键: '已登记历史版本', 值: `${String(状态.已登记版本.length)} 个` },
    ]
    if (存储占用 !== undefined) {
      let 已用MB = (存储占用.已用字节 / (1024 * 1024)).toFixed(2)
      let 配额MB = (存储占用.配额字节 / (1024 * 1024)).toFixed(0)
      详情条目.push({
        键: '本地存储占用',
        值: `${已用MB} MB / ${配额MB} MB（${存储占用.已持久化 === true ? '已持久化' : '未持久化'}）`,
      })
    }

    for (let 项 of 详情条目) {
      信息列表.append(
        创建元素('div', {
          style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '13.5px' },
          children: [
            创建元素('span', { textContent: 项.键, style: { color: 'var(--次要文字颜色)' } }),
            创建元素('span', { textContent: 项.值, style: { fontWeight: '600', color: 'var(--文字颜色)' } }),
          ],
        }),
      )
    }

    if (上次失败 !== undefined) {
      let 失败时间 = new Date(上次失败.时间).toLocaleString()
      信息列表.append(
        创建元素('div', {
          textContent: `上次升级失败（${上次失败.类型} · ${失败时间}）：${上次失败.说明}`,
          style: {
            marginTop: '6px',
            padding: '10px 12px',
            borderRadius: '8px',
            backgroundColor: 'var(--错误-背景, rgba(239, 68, 68, 0.08))',
            color: 'var(--错误前景, #dc2626)',
            fontSize: '12.5px',
            lineHeight: '1.5',
          },
        }),
      )
    }

    let 检查更新按钮 = new 主要按钮({
      文本: '检查更新',
      点击处理函数: async (): Promise<void> => {
        try {
          let 检查结果 = await 离线管理器.检查更新()
          if (检查结果 === undefined) {
            await 显示对话框('当前页面未被离线启动器控制，无法检查更新。')
            return
          }
          if (检查结果.有新版本 === false) {
            成功提示(`当前已是最新版本（${检查结果.最新版本}）`)
            return
          }
          let 当前版本文案 = 状态.已安装 === true ? `（当前版本：${状态.当前版本}）` : ''
          let 确认 = await 显示确认对话框(`发现新版本 ${检查结果.最新版本}${当前版本文案}。是否立即更新？`)
          if (确认 === true) {
            await 离线管理器.升级({ 空数据库: false })
          }
        } catch (错误: unknown) {
          错误提示(`检查更新失败：${错误 instanceof Error ? 错误.message : String(错误)}`)
        }
      },
    })

    let 空库升级按钮 = new 普通按钮({
      文本: '用空数据库升级',
      点击处理函数: async (): Promise<void> => {
        try {
          let 检查结果 = await 离线管理器.检查更新()
          if (检查结果 === undefined || 检查结果.有新版本 === false) {
            成功提示('当前没有可升级的新版本')
            return
          }
          let 确认 = await 显示确认对话框(
            `将以空数据库升级到 ${检查结果.最新版本}。当前版本的程序与数据将原样保留，之后可在维护页随时回退，切换后需重新登录。确认继续吗？`,
          )
          if (确认 === true) {
            await 离线管理器.升级({ 空数据库: true })
          }
        } catch (错误: unknown) {
          错误提示(`发起升级失败：${错误 instanceof Error ? 错误.message : String(错误)}`)
        }
      },
    })

    let 有旧版本 = 版本与槽 !== undefined && (版本与槽.版本.length > 1 || 版本与槽.槽.length > 1)
    let 清理旧版本按钮 = new 普通按钮({
      文本: '清理旧版本',
      点击处理函数: async (): Promise<void> => {
        try {
          let 确认 = await 显示确认对话框(
            '将删除所有非当前版本的历史程序与数据备份，且不可恢复（不影响当前正在使用的版本）。确认全部删除吗？',
          )
          if (确认 !== true) return
          let 结果 = await 离线管理器.一键清理()
          let 释放MB = (结果.腾出字节 / (1024 * 1024)).toFixed(2)
          成功提示(
            `已清理 ${String(结果.删除版本数)} 个旧版本和 ${String(结果.删除槽数)} 份旧数据，释放 ${释放MB} MB 空间`,
          )
          await this.当加载时()
        } catch (错误: unknown) {
          错误提示(`清理失败：${错误 instanceof Error ? 错误.message : String(错误)}`)
        }
      },
    })

    let 恢复页按钮 = new 普通按钮({
      文本: '维护与恢复',
      点击处理函数: async (): Promise<void> => {
        await 离线管理器.打开恢复页()
      },
    })

    let 下载离线按钮 = new 普通按钮({
      文本: '下载离线版本',
      点击处理函数: async (): Promise<void> => {
        if (状态.已安装 !== true) {
          await 显示对话框('当前页面未安装离线版本，无法导出独立运行程序。')
          return
        }
        this.打开下载离线版本弹窗(状态.当前版本)
      },
    })

    let 按钮栏 = 创建元素('div', {
      style: { display: 'flex', flexWrap: 'wrap', gap: '10px', marginTop: '12px' },
      children: [
        检查更新按钮,
        下载离线按钮,
        ...(上次失败 !== undefined ? [空库升级按钮] : []),
        ...(有旧版本 === true ? [清理旧版本按钮] : []),
        恢复页按钮,
      ],
    })

    let 卡片内容 = 创建元素('div', { children: [信息列表, 按钮栏] })
    return 创建设置卡片({ 标题: '离线版本与维护', 内容: 卡片内容 })
  }

  private 打开下载离线版本弹窗(当前版本: string): void {
    let 句柄: 浮层句柄 | null = null
    let 正在导出 = false
    let 当前平台: 独立程序平台 = 探测默认平台()

    let 平台下拉框 = new 普通下拉框({
      选项列表: 独立平台列表.map((项) => ({ 值: 项.平台, 文本: 项.名称 })),
      值: 当前平台,
      可访问名称: '目标平台',
    })
    平台下拉框.监听发出事件('变化', (事件) => {
      let 匹配 = 独立平台列表.find((项) => 项.平台 === 事件.detail)
      if (匹配 !== undefined) 当前平台 = 匹配.平台
    })

    let 数据库复选框 = new 复选框({ 标签: '包含当前数据库', 值: true })

    let 取消按钮 = new 普通按钮({
      文本: '取消',
      点击处理函数: async (): Promise<void> => {
        if (正在导出 === true) return
        void 句柄?.关闭()
      },
    })

    let 下载按钮 = new 主要按钮({
      文本: '开始下载',
      点击处理函数: async (): Promise<void> => {
        if (正在导出 === true) return
        正在导出 = true
        下载按钮.设置禁用(true)
        取消按钮.设置禁用(true)
        try {
          let 结果 = await 离线管理器.导出当前离线程序(当前平台, 数据库复选框.获得值())
          let 地址 = URL.createObjectURL(结果.内容)
          let 链接 = 创建元素('a', { href: 地址, download: 结果.文件名, style: { display: 'none' } })
          document.body.append(链接)
          链接.click()
          链接.remove()
          setTimeout(() => URL.revokeObjectURL(地址), 30000)
          void 句柄?.关闭()
        } catch (错误: unknown) {
          错误提示(`导出失败：${错误 instanceof Error ? 错误.message : String(错误)}`)
        } finally {
          正在导出 = false
          下载按钮.设置禁用(false)
          取消按钮.设置禁用(false)
        }
      },
    })

    let 遮罩 = 创建元素('div', {
      style: {
        position: 'fixed',
        inset: '0',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 'var(--间距-4)',
        backgroundColor: 'var(--遮罩颜色)',
        boxSizing: 'border-box',
      },
    })

    let 面板 = 创建元素('div', {
      role: 'dialog',
      tabIndex: -1,
      style: {
        width: 'min(460px, 100%)',
        maxHeight: 'min(680px, calc(100vh - 32px))',
        overflow: 'auto',
        display: 'flex',
        flexDirection: 'column',
        gap: 'var(--间距-4)',
        padding: 'var(--间距-5)',
        backgroundColor: 'var(--卡片背景颜色)',
        color: 'var(--文字颜色)',
        border: '1px solid var(--边框颜色)',
        borderRadius: 'var(--圆角-大)',
        boxShadow: 'var(--深阴影)',
        boxSizing: 'border-box',
      },
      children: [
        创建元素('div', {
          textContent: `下载离线版本（${当前版本}）`,
          style: { fontSize: '16px', fontWeight: '600', color: 'var(--文字颜色)' },
        }),
        创建元素('div', {
          textContent:
            '将当前正在运行的离线版本打包为单文件独立运行程序，无需部署服务器即可本地启动。该离线版本按原样提供，请自行做好重要数据备份；如需下载或恢复其他历史版本，请前往「维护与恢复」页面。',
          style: { fontSize: 'var(--字号-小)', color: 'var(--次要文字颜色)', lineHeight: '1.6' },
        }),
        创建元素('div', {
          style: { display: 'flex', flexDirection: 'column', gap: '6px' },
          children: [
            创建元素('div', {
              textContent: '目标平台',
              style: { fontSize: '13px', fontWeight: '600', color: 'var(--文字颜色)' },
            }),
            平台下拉框,
          ],
        }),
        数据库复选框,
        创建元素('div', {
          style: { display: 'flex', justifyContent: 'flex-end', gap: 'var(--间距-2)' },
          children: [取消按钮, 下载按钮],
        }),
      ],
    })
    面板.setAttribute('aria-modal', 'true')
    遮罩.append(面板)

    句柄 = 浮层管理器.打开({
      根元素: 遮罩,
      内容元素: 面板,
      模态: true,
      允许Escape关闭: true,
      外部关闭: '仅遮罩',
      请求关闭: async (): Promise<void> => {
        if (正在导出 === true) return
        await 句柄?.关闭()
      },
    })
  }
}
