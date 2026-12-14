import { 备份文件扩展名 } from '../../../model/offline-version/offline-version'
import { 创建元素 } from '../../global/tools/create-element'
import { 格式化文件大小 } from '../../global/tools/format-file-size'
import { 槽条目, 版本与槽列表, 版本条目 } from '../offline-manage'
import { 离线存储 } from '../offline-store'
import { 显示开发维护台预览 } from './maintenance-console'
import { 创建维护分区 } from './recovery-maintenance-ui'
import { 创建分区, 创建危险按钮, 创建按钮, 创建次要按钮, 创建段落, 创建表格 } from './shell-ui'
import { 探测默认平台, 独立平台列表, 独立程序平台 } from './standalone-export'

export type 恢复页操作集 = {
  返回动作: () => void
  升级最新版本: () => void
  重置当前版本: () => void
  彻底重置: () => void
  删除版本: (条目: 版本条目, 保留槽: boolean) => void
  回退到槽: (槽: 槽条目) => void
  导出槽: (槽: 槽条目) => void
  删除槽: (槽: 槽条目) => void
  选择备份文件: (文件: File) => void
  当前独立版本?: string
  当前独立平台?: 独立程序平台
  当前包含数据库?: boolean
  变更独立导出选项?: (版本: string, 平台: 独立程序平台, 包含数据库: boolean) => void
  导出独立程序: (版本: string, 平台: 独立程序平台, 包含数据库: boolean, 槽id?: string) => void
  申请持久存储: () => void
  一键清理: () => void
  维护运行操作: (名称: string, 任务: () => Promise<string | undefined>) => Promise<void>
  维护显示消息: (文字: string, 出错: boolean, 操作按钮?: HTMLElement[]) => void
  进入维护台: () => void
}

function 格式化时间(毫秒: number): string {
  return new Date(毫秒).toLocaleString()
}

function 简写标识(标识: string): string {
  return 标识.slice(0, 8)
}

function 创建版本表(
  列表: 版本与槽列表,
  操作回调: { 删除版本: (条目: 版本条目, 保留槽: boolean) => void },
): HTMLElement {
  return 创建表格(
    ['版本', '状态', '大小', '安装时间', '绑定存档', '数据库迁移', '操作'],
    列表.版本.map((条目): Array<string | HTMLElement> => {
      let 状态 = 条目.是当前 ? '当前使用' : 条目.绑定槽id.length === 0 ? '未使用' : '历史版本'
      let 操作: HTMLElement[] = []
      if (条目.是当前 === false) {
        操作.push(创建危险按钮('删除版本和存档', () => 操作回调.删除版本(条目, false)))
        if (条目.绑定槽id.length !== 0) 操作.push(创建次要按钮('只删版本保留存档', () => 操作回调.删除版本(条目, true)))
      }
      return [
        条目.登记.version,
        状态,
        格式化文件大小(条目.大小),
        格式化时间(条目.登记.installedAt),
        String(条目.绑定槽id.length),
        条目.登记.manifest.latestMigration,
        创建元素('div', { children: 操作, style: { display: 'flex', gap: 'var(--间距-2)' } }),
      ]
    }),
  )
}

function 创建槽表(
  列表: 版本与槽列表,
  操作回调: { 回退到槽: (槽: 槽条目) => void; 导出槽: (槽: 槽条目) => void; 删除槽: (槽: 槽条目) => void },
): HTMLElement {
  return 创建表格(
    ['标识', '绑定版本', '状态', '用途', '大小', '创建时间', '操作'],
    列表.槽.map((条目): Array<string | HTMLElement> => {
      let 操作: HTMLElement[] = []
      if (条目.是当前 === false && 条目.版本已登记 === true)
        操作.push(创建按钮('回退到此存档', () => 操作回调.回退到槽(条目)))
      操作.push(创建次要按钮('导出', () => 操作回调.导出槽(条目)))
      if (条目.是当前 === false) 操作.push(创建危险按钮('删除', () => 操作回调.删除槽(条目)))
      return [
        简写标识(条目.槽.id),
        条目.版本已登记 ? 条目.槽.version : `${条目.槽.version} (版本已删除, 只能导出)`,
        条目.是当前 ? '当前使用' : '',
        条目.槽.reason,
        格式化文件大小(条目.大小),
        格式化时间(条目.槽.createdAt),
        创建元素('div', { children: 操作, style: { display: 'flex', gap: 'var(--间距-2)' } }),
      ]
    }),
  )
}

export function 构建恢复页节点列表(
  存储: 离线存储,
  作用域: string,
  列表: 版本与槽列表,
  日志列表: Awaited<ReturnType<离线存储['读最近运行日志']>>,
  协议版本: number | undefined,
  存储文字: string,
  操作: 恢复页操作集,
): HTMLElement[] {
  let 文件选择 = 创建元素('input', {
    type: 'file',
    accept: 备份文件扩展名,
    style: { display: 'none' },
    onchange: (): void => {
      let 文件 = 文件选择.files?.[0]
      文件选择.value = ''
      if (文件 !== undefined) 操作.选择备份文件(文件)
    },
  })
  let 当前槽 = 列表.槽.find((项) => 项.是当前 === true)
  let 默认版本 =
    操作.当前独立版本 !== undefined && 列表.版本.some((项) => 项.登记.version === 操作.当前独立版本)
      ? 操作.当前独立版本
      : (列表.当前指针?.version ?? 列表.版本[0]?.登记.version ?? '')
  let 初始平台 = 操作.当前独立平台 ?? 探测默认平台()
  let 初始包含数据库 = 操作.当前包含数据库 ?? true
  let 下拉样式 = {
    padding: '6px 10px',
    borderRadius: 'var(--圆角-小)',
    border: '1px solid var(--边框颜色)',
    background: 'var(--背景颜色)',
    color: 'var(--文字颜色)',
  }
  let 查找版本对应槽 = (版本号: string): 槽条目 | undefined => {
    if (列表.当前指针?.version === 版本号 && 当前槽 !== undefined) return 当前槽
    return 列表.槽.find((项) => 项.槽.version === 版本号)
  }
  let 携带数据库复选框 = 创建元素('input', { type: 'checkbox', checked: 初始包含数据库 })
  let 数据库说明标签 = 创建元素('span', { textContent: '包含对应数据存档' })
  let 同步数据库可用性 = (版本号: string): void => {
    let 关联槽 = 查找版本对应槽(版本号)
    if (关联槽 === undefined) {
      携带数据库复选框.checked = false
      携带数据库复选框.disabled = true
      数据库说明标签.textContent = '该版本无关联数据存档（仅导出程序）'
    } else {
      携带数据库复选框.disabled = false
      携带数据库复选框.checked = 操作.当前包含数据库 ?? true
      数据库说明标签.textContent =
        关联槽.是当前 === true ? '包含当前数据存档' : `包含历史存档 (${简写标识(关联槽.槽.id)})`
    }
  }
  let 通知选项变更 = (): void => {
    let 选定平台 = 独立平台列表.find((项) => 项.平台 === 平台选择.value)
    if (选定平台 !== undefined) {
      操作.变更独立导出选项?.(版本选择.value, 选定平台.平台, 携带数据库复选框.checked)
    }
  }
  let 版本选择 = 创建元素('select', {
    style: 下拉样式,
    onchange: (): void => {
      同步数据库可用性(版本选择.value)
      通知选项变更()
    },
    children: 列表.版本.map((项) =>
      创建元素('option', {
        value: 项.登记.version,
        textContent: 项.是当前 ? `${项.登记.version}（当前使用）` : 项.登记.version,
        selected: 项.登记.version === 默认版本,
      }),
    ),
  })
  let 平台选择 = 创建元素('select', {
    style: 下拉样式,
    onchange: (): void => {
      通知选项变更()
    },
    children: 独立平台列表.map((项) =>
      创建元素('option', { value: 项.平台, textContent: 项.名称, selected: 项.平台 === 初始平台 }),
    ),
  })
  携带数据库复选框.onchange = (): void => {
    通知选项变更()
  }
  同步数据库可用性(默认版本)
  let 返回按钮 = 创建次要按钮('返回', 操作.返回动作)
  返回按钮.style.marginBottom = 'var(--间距-4)'
  return [
    返回按钮,
    创建分区('当前运行状态', [
      创建段落(
        列表.当前指针 === undefined
          ? '尚未安装任何版本'
          : `当前版本：${列表.当前指针.version} ｜ 当前数据存档：${简写标识(列表.当前指针.slotId)} ｜ 切换时间：${格式化时间(列表.当前指针.switchedAt)}`,
      ),
      创建段落(`启动器协议版本：${协议版本 ?? '未记录'}`, true),
    ]),
    创建分区('清理与存储', [
      创建段落(存储文字),
      创建元素('div', {
        style: { display: 'flex', gap: 'var(--间距-2)', flexWrap: 'wrap' },
        children: [
          创建次要按钮('申请持久存储', 操作.申请持久存储),
          创建危险按钮('一键清理所有非当前版本和存档', 操作.一键清理),
        ],
      }),
    ]),
    创建分区('在线修复与彻底重置', [
      创建段落('升级为最新版本：检查线上最新版本并进入升级流程。', true),
      创建段落('重置当前版本：仅当当前版本与线上最新版一致时，重新下载程序文件进行修复（不影响数据）。', true),
      创建段落('彻底重置：清空本地所有程序版本、数据与离线缓存，然后从头开始安装。', true),
      创建元素('div', {
        style: { display: 'flex', gap: 'var(--间距-2)', flexWrap: 'wrap', marginTop: 'var(--间距-2)' },
        children: [
          创建按钮('升级为最新版本', 操作.升级最新版本),
          创建次要按钮('重置当前版本', 操作.重置当前版本),
          创建危险按钮('彻底重置', 操作.彻底重置),
        ],
      }),
    ]),
    创建分区('导出独立离线程序', [
      创建段落('将已缓存的程序版本打包为单个本地可执行程序，无需部署服务器即可离线双击运行。', true),
      ...(列表.版本.length === 0
        ? [创建段落('尚未安装任何程序版本，无法导出。', true)]
        : [
            创建元素('div', {
              style: { display: 'flex', gap: 'var(--间距-3)', alignItems: 'center', flexWrap: 'wrap' },
              children: [
                版本选择,
                平台选择,
                创建元素('label', {
                  style: { display: 'inline-flex', alignItems: 'center', gap: '6px', cursor: 'pointer' },
                  children: [携带数据库复选框, 数据库说明标签],
                }),
                创建按钮('导出独立运行程序', () => {
                  let 选定平台 = 独立平台列表.find((项) => 项.平台 === 平台选择.value)
                  if (选定平台 === undefined) throw new Error(`未知独立程序平台: ${平台选择.value}`)
                  let 关联槽 = 查找版本对应槽(版本选择.value)
                  操作.导出独立程序(
                    版本选择.value,
                    选定平台.平台,
                    携带数据库复选框.checked,
                    携带数据库复选框.checked ? 关联槽?.槽.id : undefined,
                  )
                }),
              ],
            }),
          ]),
    ]),
    创建分区('已缓存的程序版本', [
      创建段落('保留在浏览器里的各版本程序文件（当前正在使用的版本无法删除）。', true),
      创建版本表(列表, { 删除版本: 操作.删除版本 }),
    ]),
    创建分区('历史数据存档', [
      创建段落(
        '回退到某个历史存档后，数据会回到该存档保存时的样子；当前使用的存档会原样保留，之后随时可以再切回来。',
        true,
      ),
      创建槽表(列表, { 回退到槽: 操作.回退到槽, 导出槽: 操作.导出槽, 删除槽: 操作.删除槽 }),
    ]),
    创建分区('外部备份', [
      创建段落('导出：点击下方「导出当前数据备份」或上方历史存档列表中的「导出」按钮。', true),
      创建段落('导入：点击下方「导入备份文件」选择本地备份文件，会新增为一个独立存档，不会覆盖现有数据。', true),
      文件选择,
      创建元素('div', {
        style: { display: 'flex', gap: 'var(--间距-2)', flexWrap: 'wrap' },
        children: [
          创建按钮('导入备份文件', () => 文件选择.click()),
          ...(当前槽 === undefined ? [] : [创建次要按钮('导出当前数据备份', () => 操作.导出槽(当前槽))]),
        ],
      }),
    ]),
    ...创建维护分区({
      存储,
      作用域,
      运行操作: 操作.维护运行操作,
      显示消息: 操作.维护显示消息,
      进入维护台: 操作.进入维护台,
    }),
    创建分区('最近运行日志', [
      创建表格(
        ['时间', '级别', '来源', '内容'],
        日志列表.map((日志) => [格式化时间(日志.at), 日志.level, 日志.source, 日志.message]),
      ),
    ]),
  ]
}

export function 打开开发恢复页预览(存储: 离线存储, 作用域: string, 模拟列表: 版本与槽列表): void {
  let 预览遮罩 = 创建元素('div', {
    style: {
      position: 'fixed',
      inset: '0',
      zIndex: '9999',
      overflowY: 'auto',
      background: 'var(--背景颜色)',
      color: 'var(--文字颜色)',
    },
  })
  let 预览容器 = 创建元素('main', {
    style: {
      maxWidth: '720px',
      margin: '0 auto',
      padding: 'var(--间距-5)',
      fontFamily: 'var(--字体)',
      fontSize: 'var(--字号-正文)',
      lineHeight: 'var(--行高-正文)',
    },
  })
  let 预览横幅 = 创建元素('div', {
    textContent: '本地预览模式：当前页面仅用于预览恢复页文案与界面，本页面的所有操作均无效（不会真实修改数据）。',
    style: {
      padding: '10px 14px',
      marginBottom: 'var(--间距-4)',
      borderRadius: 'var(--圆角-中)',
      border: '1px solid var(--警告颜色, #f59e0b)',
      backgroundColor: 'rgba(245, 158, 11, 0.12)',
      color: 'var(--文字颜色)',
      fontSize: '13px',
      fontWeight: '500',
    },
  })
  let 预览消息 = 创建元素('p', {
    style: { display: 'none', margin: '0 0 var(--间距-4)', color: 'var(--警告颜色, #d97706)', fontWeight: '500' },
  })
  let 预览主体 = 创建元素('div')
  let 维护台宿主 = 创建元素('div', { style: { display: 'none' } })
  let 提示无效 = (): void => {
    预览消息.textContent = '本地预览模式下，此页面的所有操作均无效（仅用于预览文案与界面）。'
    预览消息.style.display = 'block'
    预览遮罩.scrollTo({ top: 0, behavior: 'smooth' })
  }
  let 节点列表 = 构建恢复页节点列表(
    存储,
    作用域,
    模拟列表,
    [{ at: Date.now(), level: 'info', source: '页面', message: '开发预览示例日志' }],
    2,
    '已用空间 12.25 MB / 总配额 1.00 GB ｜ 持久存储：已开启（开发模式模拟）',
    {
      返回动作: () => 预览遮罩.remove(),
      升级最新版本: 提示无效,
      重置当前版本: 提示无效,
      彻底重置: 提示无效,
      删除版本: 提示无效,
      回退到槽: 提示无效,
      导出槽: 提示无效,
      删除槽: 提示无效,
      选择备份文件: 提示无效,
      导出独立程序: 提示无效,
      申请持久存储: 提示无效,
      一键清理: 提示无效,
      维护运行操作: async (): Promise<void> => 提示无效(),
      维护显示消息: 提示无效,
      进入维护台: (): void => {
        预览主体.style.display = 'none'
        维护台宿主.style.display = ''
        显示开发维护台预览(维护台宿主, (): void => {
          维护台宿主.style.display = 'none'
          预览主体.style.display = ''
        })
      },
    },
  )
  预览主体.append(预览消息, ...节点列表)
  预览容器.append(
    预览横幅,
    创建元素('h1', { textContent: '恢复页', style: { fontSize: 'var(--字号-标题)', margin: '0 0 var(--间距-4)' } }),
    预览主体,
    维护台宿主,
  )
  预览遮罩.append(预览容器)
  document.body.append(预览遮罩)
}
