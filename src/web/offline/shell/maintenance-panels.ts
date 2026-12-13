import { z } from 'zod'
import {
  升级日志模式,
  当前指针模式,
  数据库槽,
  数据库槽模式,
  框架库键,
  版本登记模式,
} from '../../../model/offline-version/offline-version'
import { 清除本机登录令牌存储 } from '../../global/manager/api-token-key'
import { 创建元素 } from '../../global/tools/create-element'
import { 格式化文件大小 } from '../../global/tools/format-file-size'
import { 核对版本缓存 } from '../offline-cache-check'
import { 读取槽数据库大小 } from '../offline-slot-file'
import { 事务操作, 离线存储 } from '../offline-store'
import { 执行提交后收尾 } from '../offline-version-op'
import { 运行JS脚本 } from './js-runner'
import { 外壳SQLite客户端 } from './shell-sqlite-client'
import { 创建危险按钮, 创建按钮, 创建次要按钮, 创建段落, 创建表格 } from './shell-ui'

// 维护台的各个功能面板. 所有面板只通过 维护上下文 访问存储和外壳 SQLite Worker.
// 任何写入之前都先调用 确保快照 (一个维护会话里只在第一次写入前复制一次当前槽)

export type 维护存储接口 = Pick<
  离线存储,
  | '读当前指针'
  | '读升级日志'
  | '读全部版本登记'
  | '读全部数据库槽'
  | '读数据库槽'
  | '读最近运行日志'
  | '读最近维护日志'
  | '提交事务'
>

export type 维护上下文 = {
  存储: 维护存储接口
  客户端: Pick<外壳SQLite客户端, '执行SQL'>
  作用域: string
  是预览?: true
  确保快照: () => Promise<void>
  标记有写入: () => void
  记录: (操作: string, 细节: string, 成功: boolean) => Promise<void>
}

let SQL展示行数 = 200
let 文本框样式 = {
  width: '100%',
  boxSizing: 'border-box',
  fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
  fontSize: 'var(--字号-小)',
  padding: 'var(--间距-2)',
  border: '1px solid var(--边框颜色)',
  borderRadius: 'var(--圆角-中)',
  background: 'var(--背景颜色)',
  color: 'var(--文字颜色)',
} as const

function 取说明(错误: unknown): string {
  return 错误 instanceof Error ? 错误.message : String(错误)
}

function 格式化时间(毫秒: number): string {
  return new Date(毫秒).toLocaleString()
}

function 创建结果区(): HTMLElement {
  return 创建元素('div', { style: { whiteSpace: 'pre-wrap', marginTop: 'var(--间距-3)' } })
}

function 显示文字(区: HTMLElement, 文字: string, 出错: boolean): void {
  区.replaceChildren(
    创建元素('p', { textContent: 文字, style: { margin: '0', color: 出错 ? 'var(--错误前景)' : 'var(--成功前景)' } }),
  )
}

function 槽标签(槽: 数据库槽, 当前槽id: string | undefined): string {
  return `${槽.id.slice(0, 8)} / 版本 ${槽.version} / ${槽.reason} / ${格式化时间(槽.createdAt)}${槽.id === 当前槽id ? ' (当前)' : ''}`
}

async function 创建槽选择(
  上下文: 维护上下文,
): Promise<{ 选择: HTMLSelectElement; 槽列表: 数据库槽[]; 当前槽id: string | undefined }> {
  let [槽列表, 指针] = await Promise.all([上下文.存储.读全部数据库槽(), 上下文.存储.读当前指针()])
  let 选择 = 创建元素('select', {
    style: { ...文本框样式, width: 'auto' },
    children: 槽列表.map((槽) => 创建元素('option', { value: 槽.id, textContent: 槽标签(槽, 指针?.slotId) })),
  })
  if (指针 !== undefined) 选择.value = 指针.slotId
  return { 选择, 槽列表, 当前槽id: 指针?.slotId }
}

/** SQL 面板: 只读执行可针对任意槽; 写入只允许针对当前槽, 且第一次写入前自动快照 */
export async function 创建SQL面板(上下文: 维护上下文): Promise<HTMLElement> {
  let { 选择, 槽列表, 当前槽id } = await 创建槽选择(上下文)
  let 输入 = 创建元素('textarea', {
    rows: 8,
    spellcheck: false,
    style: 文本框样式,
    placeholder: 'SELECT name FROM sqlite_master;',
  })
  let 事务勾选 = 创建元素('input', { type: 'checkbox', checked: true })
  let 结果区 = 创建结果区()

  let 渲染结果 = (结果: Awaited<ReturnType<外壳SQLite客户端['执行SQL']>>): void => {
    结果区.replaceChildren(
      创建段落(`执行成功, 影响 ${结果.变更行数} 行, ${结果.结果集.length} 个结果集`),
      ...结果.结果集.flatMap((集, 序号): HTMLElement[] => [
        创建段落(
          `结果集 ${序号 + 1}: ${集.rows.length} 行${集.truncated ? ` (只显示前 ${SQL展示行数} 行)` : ''}`,
          true,
        ),
        创建表格(
          集.columns,
          集.rows.map((行) => 行.map((值) => (值 === null ? 'NULL' : String(值)))),
        ),
      ]),
    )
  }

  let 执行 = async (只读: boolean): Promise<void> => {
    let SQL = 输入.value
    let 槽 = 槽列表.find((项) => 项.id === 选择.value)
    if (槽 === undefined || SQL.trim() === '') {
      显示文字(结果区, '请先选择数据库槽并输入 SQL', true)
      return
    }
    if (只读 === false && 槽.id !== 当前槽id) {
      显示文字(结果区, '写入只能针对当前使用的数据库槽. 要修改其他槽, 请先在恢复页回退到它', true)
      return
    }
    显示文字(结果区, '正在执行...', false)
    let 摘要 = `槽 ${槽.id.slice(0, 8)} ${只读 ? '只读' : '写入'}: ${SQL.replaceAll(/\s+/gu, ' ').slice(0, 200)}`
    try {
      if ((await 读取槽数据库大小(槽.fileName)) === 0) throw new Error('这个数据库槽是空的, 没有可操作的内容')
      if (只读 === false) {
        await 上下文.确保快照()
        // 写入可能已部分生效, 即使随后报错也要求退出时刷新页面
        上下文.标记有写入()
      }
      let 结果 = await 上下文.客户端.执行SQL(槽.fileName, SQL, { 只读, 事务: 事务勾选.checked, 最大行数: SQL展示行数 })
      渲染结果(结果)
      await 上下文.记录('执行SQL', 摘要, true)
    } catch (错误) {
      显示文字(结果区, `执行失败: ${取说明(错误)}`, true)
      await 上下文.记录('执行SQL', `${摘要} -> ${取说明(错误)}`, false)
    }
  }

  return 创建元素('div', {
    children: [
      创建段落(
        '只读执行可以针对任意槽 (以只读方式打开数据库, 写入会被拒绝). 写入只能针对当前槽, 第一次写入前会自动保存快照.',
        true,
      ),
      创建元素('div', { children: ['数据库槽: ', 选择], style: { marginBottom: 'var(--间距-2)' } }),
      输入,
      创建元素('label', {
        children: [事务勾选, ' 在一个事务里执行 (任何一条失败整体回滚)'],
        style: { display: 'block', margin: 'var(--间距-2) 0' },
      }),
      创建元素('div', {
        style: { display: 'flex', gap: 'var(--间距-2)', flexWrap: 'wrap' },
        children: [
          创建按钮('只读执行', () => void 执行(true)),
          创建危险按钮('写入执行 (先自动快照)', () => void 执行(false)),
        ],
      }),
      结果区,
    ],
  })
}

type 记录项 = {
  标签: string
  读取: () => unknown
  // 校验并转成要写入的事务操作, 校验失败抛出
  构造写入: (文本: string) => { 操作: 事务操作[]; 切换指针: boolean; 提醒: string | undefined }
  删除操作: 事务操作[] | undefined
}

async function 收集记录项(存储: 维护存储接口): Promise<记录项[]> {
  let [指针, 升级日志, 登记列表, 槽列表] = await Promise.all([
    存储.读当前指针(),
    存储.读升级日志(),
    存储.读全部版本登记(),
    存储.读全部数据库槽(),
  ])
  let 解析 = <T>(模式: z.ZodType<T>, 文本: string): T => {
    let 结果 = 模式.safeParse(JSON.parse(文本))
    if (结果.success === false) throw new Error(`记录不符合契约: ${结果.error.message}`)
    return 结果.data
  }
  let 列表: 记录项[] = []
  if (指针 !== undefined)
    列表.push({
      标签: '当前指针',
      读取: () => 指针,
      构造写入: (文本) => {
        let 新值 = 解析(当前指针模式, 文本)
        let 目标槽 = 槽列表.find((槽) => 槽.id === 新值.slotId)
        let 提醒 =
          目标槽 === undefined
            ? `指针指向的数据库槽 ${新值.slotId} 不存在`
            : 目标槽.version !== 新值.version
              ? `指针版本 ${新值.version} 与槽绑定的版本 ${目标槽.version} 不一致`
              : 登记列表.some((登记) => 登记.version === 新值.version) === false
                ? `版本 ${新值.version} 没有登记`
                : undefined
        return {
          // 指针记录被改写: switchedAt 取现在, 作为新的令牌代数
          操作: [{ 仓库: 'kv', 类型: '写入', 键: 框架库键.当前指针, 值: { ...新值, switchedAt: Date.now() } }],
          切换指针: true,
          提醒,
        }
      },
      删除操作: undefined,
    })
  if (升级日志 !== undefined)
    列表.push({
      标签: '升级日志',
      读取: () => 升级日志,
      构造写入: (文本) => ({
        操作: [{ 仓库: 'kv', 类型: '写入', 键: 框架库键.升级日志, 值: 解析(升级日志模式, 文本) }],
        切换指针: false,
        提醒: undefined,
      }),
      删除操作: [{ 仓库: 'kv', 类型: '删除', 键: 框架库键.升级日志 }],
    })
  for (let 登记 of 登记列表)
    列表.push({
      标签: `版本登记 ${登记.version}`,
      读取: () => 登记,
      构造写入: (文本) => {
        let 新值 = 解析(版本登记模式, 文本)
        if (新值.version !== 登记.version) throw new Error('不能修改版本登记的版本号 (它是记录的键)')
        return { 操作: [{ 仓库: 'versions', 类型: '写入', 值: 新值 }], 切换指针: false, 提醒: undefined }
      },
      删除操作: undefined,
    })
  for (let 槽 of 槽列表)
    列表.push({
      标签: `数据库槽 ${槽.id.slice(0, 8)}`,
      读取: () => 槽,
      构造写入: (文本) => {
        let 新值 = 解析(数据库槽模式, 文本)
        if (新值.id !== 槽.id) throw new Error('不能修改数据库槽的 id (它是记录的键)')
        return { 操作: [{ 仓库: 'slots', 类型: '写入', 值: 新值 }], 切换指针: false, 提醒: undefined }
      },
      删除操作: undefined,
    })
  return 列表
}

/** 记录面板: 查看和修改当前指针, 版本登记, 升级日志, 数据库槽记录. 保存前用契约模式校验 */
export async function 创建记录面板(上下文: 维护上下文): Promise<HTMLElement> {
  let 记录列表 = await 收集记录项(上下文.存储)
  let 选择 = 创建元素('select', {
    style: { ...文本框样式, width: 'auto' },
    children: 记录列表.map((项, 序号) => 创建元素('option', { value: String(序号), textContent: 项.标签 })),
  })
  let 输入 = 创建元素('textarea', { rows: 16, spellcheck: false, style: 文本框样式 })
  let 结果区 = 创建结果区()
  let 当前项 = (): 记录项 | undefined => 记录列表[Number(选择.value)]
  let 载入 = (): void => {
    let 项 = 当前项()
    输入.value = 项 === undefined ? '' : JSON.stringify(项.读取(), null, 2)
    结果区.replaceChildren()
  }
  选择.onchange = 载入
  载入()

  let 提交 = async (
    操作: string,
    项: 记录项,
    事务操作列表: 事务操作[],
    切换指针: boolean,
    提醒: string | undefined,
  ): Promise<void> => {
    if (提醒 !== undefined && confirm(`${提醒}.\n仍然保存吗?`) === false) return
    if (confirm(`即将${操作} "${项.标签}". 保存前会自动保存一次快照 (本次会话第一次写入时). 是否继续?`) === false)
      return
    try {
      await 上下文.确保快照()
      上下文.标记有写入()
      await 上下文.存储.提交事务(事务操作列表)
      // 已提交: 令牌清除放在收尾区, 失败只记日志
      let 收尾说明 = 切换指针 === true ? await 执行提交后收尾('清除本机登录令牌', 清除本机登录令牌存储) : undefined
      显示文字(结果区, `${操作}完成. 重新打开本面板可以看到最新状态`, false)
      await 上下文.记录(
        `${操作}记录`,
        `${项.标签}: ${输入.value.replaceAll(/\s+/gu, ' ').slice(0, 300)}${收尾说明 === undefined ? '' : `. ${收尾说明}`}`,
        true,
      )
    } catch (错误) {
      显示文字(结果区, `${操作}失败: ${取说明(错误)}`, true)
      await 上下文.记录(`${操作}记录`, `${项.标签}: ${取说明(错误)}`, false)
    }
  }

  let 保存 = (): void => {
    let 项 = 当前项()
    if (项 === undefined) return
    let 构造: ReturnType<记录项['构造写入']>
    try {
      构造 = 项.构造写入(输入.value)
    } catch (错误) {
      显示文字(结果区, `校验未通过, 没有保存: ${取说明(错误)}`, true)
      return
    }
    void 提交('修改', 项, 构造.操作, 构造.切换指针, 构造.提醒)
  }
  let 删除 = (): void => {
    let 项 = 当前项()
    if (项?.删除操作 === undefined) {
      显示文字(结果区, '这条记录不支持删除', true)
      return
    }
    void 提交('删除', 项, 项.删除操作, false, undefined)
  }

  return 创建元素('div', {
    children: [
      创建段落('直接修改框架库里的记录. 保存前用契约校验格式, 但不保证记录之间互相一致. 修改指针后需要重新登录.', true),
      创建元素('div', { children: ['记录: ', 选择], style: { marginBottom: 'var(--间距-2)' } }),
      输入,
      创建元素('div', {
        style: { display: 'flex', gap: 'var(--间距-2)', marginTop: 'var(--间距-2)', flexWrap: 'wrap' },
        children: [创建危险按钮('保存修改', 保存), 创建次要按钮('删除这条记录', 删除)],
      }),
      结果区,
    ],
  })
}

/** 缓存面板: 浏览各版本缓存的文件列表并逐个核对 sha256 */
export async function 创建缓存面板(上下文: 维护上下文): Promise<HTMLElement> {
  let 登记列表 = await 上下文.存储.读全部版本登记()
  let 选择 = 创建元素('select', {
    style: { ...文本框样式, width: 'auto' },
    children: 登记列表.map((登记) => 创建元素('option', { value: 登记.version, textContent: `版本 ${登记.version}` })),
  })
  let 结果区 = 创建结果区()
  let 核对 = async (): Promise<void> => {
    if (上下文.是预览 === true) {
      显示文字(结果区, '本地预览模式下，此操作无效（仅用于预览文案与界面）。', true)
      return
    }
    let 登记 = 登记列表.find((项) => 项.version === 选择.value)
    if (登记 === undefined) {
      显示文字(结果区, '没有已登记的版本', true)
      return
    }
    显示文字(结果区, '正在逐个文件核对大小和 sha256...', false)
    try {
      let 结果 = await 核对版本缓存(上下文.作用域, 登记)
      结果区.replaceChildren(
        创建段落(
          `版本 ${登记.version}: ${结果.结果}, 共 ${结果.文件.length} 个文件, 缓存里多余 ${结果.多余文件.length} 个`,
        ),
        创建表格(
          ['文件', '清单大小', '状态', '说明'],
          结果.文件.map((项) => [项.path, 格式化文件大小(项.期望大小), 项.状态, 项.说明]),
        ),
        ...(结果.多余文件.length === 0 ? [] : [创建段落(`缓存里清单之外的文件:\n${结果.多余文件.join('\n')}`, true)]),
      )
      await 上下文.记录('核对缓存', `版本 ${登记.version}: ${结果.结果}`, 结果.结果 === '一致')
    } catch (错误) {
      显示文字(结果区, `核对失败: ${取说明(错误)}`, true)
    }
  }
  return 创建元素('div', {
    children: [
      创建段落('列出版本缓存里的文件并重新计算哈希, 和登记的清单逐项比对.', true),
      创建元素('div', { children: [选择, ' ', 创建按钮('核对', () => void 核对())] }),
      结果区,
    ],
  })
}

/** 日志面板: 最近的运行日志与维护操作日志 */
export async function 创建日志面板(上下文: 维护上下文): Promise<HTMLElement> {
  let [运行日志, 维护日志] = await Promise.all([上下文.存储.读最近运行日志(200), 上下文.存储.读最近维护日志(200)])
  return 创建元素('div', {
    children: [
      创建元素('h3', { textContent: '维护操作日志 (最近 200 条)', style: { fontSize: 'var(--字号-正文)' } }),
      创建表格(
        ['时间', '操作', '结果', '细节'],
        维护日志.map((项) => [格式化时间(项.at), 项.operation, 项.success ? '成功' : '失败', 项.detail]),
      ),
      创建元素('h3', { textContent: '运行日志 (最近 200 条)', style: { fontSize: 'var(--字号-正文)' } }),
      创建表格(
        ['时间', '级别', '来源', '内容'],
        运行日志.map((项) => [格式化时间(项.at), 项.level, 项.source, 项.message]),
      ),
    ],
  })
}

/** 高级模式: 在独立 Worker 里运行任意 JS, 能力与补丁的 js 类型相同 (对当前槽执行 SQL, 读取版本记录) */
export function 创建高级面板(上下文: 维护上下文): HTMLElement {
  let 代码输入 = 创建元素('textarea', {
    rows: 12,
    spellcheck: false,
    style: 文本框样式,
    placeholder: "let 结果 = await 执行SQL('SELECT count(*) AS n FROM user');\nreturn 结果",
  })
  let 结果区 = 创建结果区()
  let 运行 = async (): Promise<void> => {
    if (上下文.是预览 === true) {
      显示文字(结果区, '本地预览模式下，此操作无效（仅用于预览文案与界面）。', true)
      return
    }
    let 代码 = 代码输入.value
    if (代码.trim() === '') return
    if (confirm('脚本可以读写当前数据库. 运行前会自动保存快照. 确认运行?') === false) return
    显示文字(结果区, '正在运行...', false)
    let 摘要 = 代码.replaceAll(/\s+/gu, ' ').slice(0, 200)
    try {
      let 指针 = await 上下文.存储.读当前指针()
      let 槽 = 指针 === undefined ? undefined : await 上下文.存储.读数据库槽(指针.slotId)
      if (槽 === undefined) throw new Error('当前指针指向的数据库槽不存在')
      let 当前槽 = 槽
      if ((await 读取槽数据库大小(当前槽.fileName)) === 0) throw new Error('当前数据库槽是空的')
      await 上下文.确保快照()
      上下文.标记有写入()
      let 返回值 = await 运行JS脚本(代码, {
        执行SQL: async (sql) =>
          (await 上下文.客户端.执行SQL(当前槽.fileName, sql, { 只读: false, 事务: false, 最大行数: SQL展示行数 }))
            .结果集,
        读取版本记录: () => 上下文.存储.读全部版本登记(),
      })
      显示文字(结果区, `运行完成${返回值 === undefined ? ', 脚本没有返回值' : `, 返回值: ${返回值}`}`, false)
      await 上下文.记录('运行JS', 摘要, true)
    } catch (错误) {
      显示文字(结果区, `运行失败: ${取说明(错误)}`, true)
      await 上下文.记录('运行JS', `${摘要} -> ${取说明(错误)}`, false)
    }
  }
  return 创建元素('div', {
    children: [
      创建段落(
        '高级模式: 在独立 Worker 里运行任意 JS. 脚本可用 执行SQL(sql) (对当前槽, 返回结果集数组) 和 读取版本记录(), 返回值会显示出来. 脚本不受签名保护, 只运行你自己信任的内容.',
        true,
      ),
      代码输入,
      创建元素('div', { children: 创建危险按钮('运行脚本', () => void 运行()), style: { marginTop: 'var(--间距-2)' } }),
      结果区,
    ],
  })
}
