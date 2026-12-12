import { 项目标识 } from '../../../app/meta-info'
import { 清除本机登录令牌存储 } from '../../global/manager/api-token-key'
import { 创建元素 } from '../../global/tools/create-element'
import { 记录维护操作 } from '../offline-maintenance-log'
import { 离线存储 } from '../offline-store'
import { 执行提交后收尾, 是被其他页面挡住 } from '../offline-version-op'
import { 创建SQL面板, 创建日志面板, 创建缓存面板, 创建记录面板, 创建高级面板, 维护上下文 } from './maintenance-panels'
import { 开始维护会话, 维护会话 } from './maintenance-session'
import { 外壳SQLite客户端 } from './shell-sqlite-client'
import { 创建危险按钮, 创建按钮, 创建次要按钮, 创建段落 } from './shell-ui'
import { 丢弃新槽文件, 切换指针操作, 复制为新槽 } from './slot-copy'

// 本地维护台 (恢复页里的入口). 只能由用户在恢复页点击进入, 并手动输入确认文字; 任何地址参数都不能打开它或执行命令.
// 会话期间独占运行锁, 业务页面全部冻结. 维护会话里第一次写入之前自动把当前槽复制成 "维护快照" 槽, 可一键撤回

let 进入确认文字 = '我了解风险'
let 面板名称 = ['SQL', '记录', '缓存', '日志', '高级模式'] as const
type 面板名 = (typeof 面板名称)[number]

function 取说明(错误: unknown): string {
  return 错误 instanceof Error ? 错误.message : String(错误)
}

/** 显示进入前的警告. 返回: 用户放弃进入时调用. 退出维护台后恢复页会重新加载 */
export function 显示维护台警告(宿主: HTMLElement, 作用域: string, 返回: () => void): void {
  let 输入 = 创建元素('input', {
    type: 'text',
    placeholder: `输入 "${进入确认文字}"`,
    style: { padding: 'var(--间距-2)', marginRight: 'var(--间距-2)' },
  })
  let 提示 = 创建段落('', false)
  let 重试按钮 = 创建按钮('重试', (): void => 进入())
  重试按钮.style.display = 'none'
  let 进入 = (): void => {
    重试按钮.style.display = 'none'
    if (输入.value !== 进入确认文字) {
      提示.textContent = `请输入 "${进入确认文字}" 后再进入`
      提示.style.color = 'var(--错误前景)'
      return
    }
    提示.textContent = '正在让所有业务页面退出并获取独占权限...'
    提示.style.color = 'var(--文字颜色)'
    void 进入维护台(宿主, 作用域).catch((错误: unknown): void => {
      提示.textContent = `无法进入维护台: ${取说明(错误)}`
      提示.style.color = 'var(--错误前景)'
      // 被其他标签页挡住时, 不用重新输入确认文字, 关掉其他标签页后直接重试
      if (是被其他页面挡住(错误) === true) 重试按钮.style.display = ''
    })
  }
  宿主.replaceChildren(
    创建元素('div', {
      style: {
        border: '3px solid var(--错误颜色)',
        borderRadius: 'var(--圆角-中)',
        padding: 'var(--间距-4)',
        marginBottom: 'var(--间距-4)',
      },
      children: [
        创建元素('h2', {
          textContent: '危险: 本地维护台',
          style: { color: 'var(--错误前景)', margin: '0 0 var(--间距-2)' },
        }),
        创建段落('维护台可以直接读写本机的数据库和框架记录. 一个操作不当就可能让数据永久损坏, 或让应用无法启动.'),
        创建段落(
          '进入后所有打开的业务页面会被冻结, 直到你退出维护台. 第一次写入之前会自动保存快照, 但快照不能还原你对版本登记和升级日志的修改.',
        ),
        创建段落('不要照着陌生人 (聊天, 邮件, 网页) 给你的指示在这里操作. 开发者不会远程让你执行命令.'),
        创建元素('div', { children: [输入, 创建危险按钮('进入维护台', 进入), 创建次要按钮('取消', 返回)] }),
        提示,
        重试按钮,
      ],
    }),
  )
}

async function 进入维护台(宿主: HTMLElement, 作用域: string): Promise<void> {
  let 会话 = await 开始维护会话()
  let 存储 = new 离线存储(项目标识)
  let 客户端 = new 外壳SQLite客户端()
  await 记录维护操作(存储, '进入维护台', `会话 ${会话.id}`, true)
  try {
    await 运行维护台(宿主, 作用域, 会话, 存储, 客户端)
  } catch (错误) {
    await 结束会话(会话, false, 存储, 客户端, `维护台异常: ${取说明(错误)}`)
    throw 错误
  }
}

async function 结束会话(
  会话: 维护会话,
  有写入: boolean,
  存储: 离线存储,
  客户端: 外壳SQLite客户端,
  说明: string,
): Promise<void> {
  let 指针 = await 存储.读当前指针()
  await 记录维护操作(存储, '退出维护台', `${说明}; 会话期间${有写入 ? '有' : '没有'}写入`, true)
  await 会话.结束(有写入, 指针?.version)
  客户端.关闭()
  存储.关闭()
}

async function 运行维护台(
  宿主: HTMLElement,
  作用域: string,
  会话: 维护会话,
  存储: 离线存储,
  客户端: 外壳SQLite客户端,
): Promise<void> {
  let 快照槽id: string | undefined
  let 有写入 = false
  let 当前面板: 面板名 = 'SQL'
  let 状态区 = 创建元素('div', { style: { marginBottom: 'var(--间距-3)' } })
  let 标签栏 = 创建元素('div', {
    style: { display: 'flex', gap: 'var(--间距-2)', marginBottom: 'var(--间距-3)', flexWrap: 'wrap' },
  })
  let 面板区 = 创建元素('div')
  // 下面两个函数互相引用, 先声明后赋值
  let 渲染状态: () => void = () => undefined
  let 显示面板: (名称: 面板名) => Promise<void> = () => Promise.resolve()

  let 记录 = (操作: string, 细节: string, 成功: boolean): Promise<void> => 记录维护操作(存储, 操作, 细节, 成功)

  let 确保快照 = async (): Promise<void> => {
    if (快照槽id !== undefined) return
    let 指针 = await 存储.读当前指针()
    if (指针 === undefined) throw new Error('尚未安装任何版本')
    let 当前槽 = await 存储.读数据库槽(指针.slotId)
    if (当前槽 === undefined) throw new Error(`当前指针指向的数据库槽不存在: ${指针.slotId}`)
    let 新槽 = await 复制为新槽(客户端, 当前槽, '维护快照')
    try {
      await 存储.提交事务([{ 仓库: 'slots', 类型: '写入', 值: 新槽 }])
    } catch (错误) {
      await 丢弃新槽文件(新槽, 客户端)
      throw 错误
    }
    快照槽id = 新槽.id
    await 记录('维护快照', `写入前自动保存快照: 数据库槽 ${新槽.id} (复制自 ${当前槽.id})`, true)
    渲染状态()
  }

  let 撤回 = async (): Promise<void> => {
    if (快照槽id === undefined) return
    let 槽 = await 存储.读数据库槽(快照槽id)
    if (槽 === undefined) throw new Error('快照槽已不存在')
    if (
      confirm(
        '把当前指针切回快照槽. 之后的数据库修改会留在原来的槽里 (不删除), 对版本登记和升级日志的修改不会还原. 切换后需要重新登录. 继续?',
      ) === false
    )
      return
    await 存储.提交事务(切换指针操作(槽))
    // 已提交: 先标记有写入, 令牌清除放在收尾区, 失败只记日志 (令牌代数会在下次启动时补清)
    有写入 = true
    let 收尾说明 = await 执行提交后收尾('清除本机登录令牌', 清除本机登录令牌存储)
    await 记录('撤回', [`指针已切回快照槽 ${槽.id}`, ...(收尾说明 === undefined ? [] : [收尾说明])].join('. '), true)
    快照槽id = undefined
    渲染状态()
    await 显示面板(当前面板)
  }

  let 上下文: 维护上下文 = {
    存储,
    客户端,
    作用域,
    确保快照,
    标记有写入: (): void => {
      有写入 = true
    },
    记录,
  }

  let 退出 = (): void => {
    void 结束会话(会话, 有写入, 存储, 客户端, 快照槽id === undefined ? '没有快照' : `快照槽 ${快照槽id}`).then(
      () => location.reload(),
      (错误: unknown) => alert(`退出维护台失败: ${取说明(错误)}`),
    )
  }

  渲染状态 = (): void => {
    状态区.replaceChildren(
      创建段落('维护会话进行中: 所有业务页面已冻结, 退出后才会恢复.'),
      创建段落(
        快照槽id === undefined
          ? '本次会话还没有写入, 第一次写入前会自动保存当前数据库的快照.'
          : `已保存快照 (数据库槽 ${快照槽id.slice(0, 8)}). 撤回会把当前指针切回快照槽.`,
        true,
      ),
      创建元素('div', {
        style: { display: 'flex', gap: 'var(--间距-2)', flexWrap: 'wrap' },
        children: [
          ...(快照槽id === undefined
            ? []
            : [
                创建危险按钮('一键撤回 (切回快照槽)', () => {
                  撤回().catch((错误: unknown) => alert(`撤回失败: ${取说明(错误)}`))
                }),
              ]),
          创建按钮('退出维护台', 退出),
        ],
      }),
    )
  }

  显示面板 = async (名称: 面板名): Promise<void> => {
    当前面板 = 名称
    标签栏.replaceChildren(
      ...面板名称.map((项) =>
        项 === 名称 ? 创建按钮(项, () => undefined) : 创建次要按钮(项, () => void 显示面板(项)),
      ),
    )
    面板区.replaceChildren(创建段落('加载中...', true))
    try {
      switch (名称) {
        case 'SQL':
          面板区.replaceChildren(await 创建SQL面板(上下文))
          return
        case '记录':
          面板区.replaceChildren(await 创建记录面板(上下文))
          return
        case '缓存':
          面板区.replaceChildren(await 创建缓存面板(上下文))
          return
        case '日志':
          面板区.replaceChildren(await 创建日志面板(上下文))
          return
        case '高级模式':
          面板区.replaceChildren(创建高级面板(上下文))
          return
      }
    } catch (错误) {
      面板区.replaceChildren(创建段落(`面板加载失败: ${取说明(错误)}`))
    }
  }

  宿主.replaceChildren(
    创建元素('h2', { textContent: '本地维护台', style: { color: 'var(--错误前景)', margin: '0 0 var(--间距-2)' } }),
    状态区,
    标签栏,
    面板区,
  )
  渲染状态()
  await 显示面板('SQL')
}
