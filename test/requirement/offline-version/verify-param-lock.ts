import { z } from 'zod'
import { 流程, 需求测试, 验收点 } from '../../../src/model/test-requirement'
import { 校验查询参数名, 运行锁名 } from '../../../src/web/offline/offline-protocol'
import { 首次安装并进入应用 } from '../../requirement-support/offline-version/offline-test-app'
import { 创建临时目录, type 持久浏览器 } from '../../requirement-support/offline-version/offline-test-browser'
import { 组装站点 } from '../../requirement-support/offline-version/offline-test-build'
import { 启动浏览器 } from '../../requirement-support/offline-version/offline-test-crash'
import {
  核对,
  离线行为,
  离线观察,
  type 离线流程状态,
} from '../../requirement-support/offline-version/offline-test-flow'
import {
  探针申请独占运行锁,
  探针释放独占运行锁,
  等待条件,
} from '../../requirement-support/offline-version/offline-test-hardening'
import { 在页面求值, type 离线测试引擎 } from '../../requirement-support/offline-version/offline-test-page'
import { 静态站点服务 } from '../../requirement-support/offline-version/offline-test-server'
import { 业务需求, 验收点们 } from './index.requirement'

// 回归测试: 普通业务页面在地址里带上 offline-verify 校验参数, 不能借此进入校验模式而跳过运行锁.
// 校验模式只属于升级页打开的隐藏 iframe; 普通页面若跳过运行锁, 就能在升级独占期间写入当前数据库

type 状态 = 离线流程状态 & { 浏览器?: 持久浏览器; 探针?: 离线测试引擎; 事实: Map<string, unknown> }

let 运行锁状态模式 = z.object({ 独占持有: z.number(), 共享持有: z.number(), 共享排队: z.number() }).strict()
type 运行锁状态 = z.infer<typeof 运行锁状态模式>

function 必需<T>(值: T | undefined, 名称: string): T {
  if (值 === undefined) throw new Error(`流程状态缺少 ${名称}`)
  return 值
}

async function 读取运行锁状态(引擎: 离线测试引擎): Promise<运行锁状态> {
  return await 在页面求值(
    引擎,
    `async (_元素, 锁名) => {
      let 查询 = await navigator.locks.query()
      let 持有 = 查询.held ?? []
      let 排队 = 查询.pending ?? []
      return {
        独占持有: 持有.filter((项) => 项.name === 锁名 && 项.mode === 'exclusive').length,
        共享持有: 持有.filter((项) => 项.name === 锁名 && 项.mode === 'shared').length,
        共享排队: 排队.filter((项) => 项.name === 锁名 && 项.mode === 'shared').length,
      }
    }`,
    运行锁状态模式,
    运行锁名,
  )
}

let 业务流程 = new 流程<状态>({
  初始化: async (工具): Promise<状态> => {
    let 站点 = await 组装站点({ 版本: '1.0.0' })
    let 服务 = await 静态站点服务.启动(站点)
    return { 工具, 服务, 事实: new Map() }
  },
  名称: '普通页面带校验参数不能绕过运行锁',
  标签们: ['浏览器', '运行锁', '安全'],
  测试思路:
    '用持久化浏览器目录安装 1.0.0。关闭业务页面后, 让同源的探针页取得运行锁的独占模式 (相当于升级正在独占)。然后新开页面打开当前版本的登录页并带上 offline-verify=arbitrary, 核对地址里的校验参数被启动器去掉, 页面申请了共享运行锁并排在独占锁后面等待, 没有持有共享锁 (即没有进入校验模式跳过运行锁)。最后释放独占锁, 核对页面取得共享锁。修复前这个页面会进入校验模式, 根本不申请运行锁。',
  步骤们: [
    离线行为<状态>('安装 1.0.0, 关闭业务页面后让探针页独占运行锁', async (当前状态, 提交附件): Promise<状态> => {
      let 浏览器 = await 启动浏览器(创建临时目录('verify-param-lock'), '回归: 校验参数绕过运行锁', { 带钩子: false })
      当前状态.浏览器 = 浏览器
      await 首次安装并进入应用(浏览器.引擎, 当前状态.服务.根地址(), { 已注入脚本: true })
      let 探针 = await 浏览器.新开页面()
      await 探针.页面.goto(`${当前状态.服务.源()}/probe`, { waitUntil: 'domcontentloaded' })
      当前状态.探针 = 探针.引擎
      await 浏览器.页面().close({ runBeforeUnload: false })
      await 等待条件('业务页面关闭后没有页面持有运行锁', async (): Promise<boolean> => {
        let 锁 = await 读取运行锁状态(探针.引擎)
        return 锁.共享持有 === 0 && 锁.共享排队 === 0
      })
      await 探针申请独占运行锁(探针.引擎)
      await 等待条件(
        '探针页取得独占运行锁',
        async (): Promise<boolean> => (await 读取运行锁状态(探针.引擎)).独占持有 === 1,
      )
      提交附件([
        {
          类型: '文本',
          内容: '决策说明\n探针页在作用域之外 (同源, 不受启动器控制), 只用来持有独占运行锁, 相当于升级页正在独占。',
        },
      ])
      return 当前状态
    }),
    离线行为<状态>(
      '独占期间打开带 offline-verify=arbitrary 的当前版本登录页',
      async (当前状态, 提交附件): Promise<状态> => {
        let 浏览器 = 必需(当前状态.浏览器, '浏览器')
        let 探针 = 必需(当前状态.探针, '探针')
        let 业务页 = await 浏览器.新开页面()
        let 地址 = new URL('v/1.0.0/login.html', 当前状态.服务.根地址())
        地址.searchParams.set(校验查询参数名, 'arbitrary')
        // 启动器会重定向到去掉参数的地址, 只等到收到响应即可, 之后按条件等待
        await 业务页.页面.goto(地址.href, { waitUntil: 'commit' }).catch((): void => undefined)
        // 这里只等页面落到登录页, 参数是否被去掉放到观察里核对: 让 "绕过运行锁" 本身成为失败点
        await 等待条件(
          '页面落到当前版本的登录页',
          (): Promise<boolean> => Promise.resolve(new URL(业务页.页面.url()).pathname.endsWith('/v/1.0.0/login.html')),
        )
        await 业务页.页面.waitForLoadState('domcontentloaded')
        await 等待条件(
          '页面申请了共享运行锁',
          async (): Promise<boolean> => (await 读取运行锁状态(探针)).共享排队 >= 1,
          20_000,
        )
        // 再观察一会儿, 确认它一直在排队, 没有绕过独占锁
        await new Promise<void>((完成): void => void setTimeout(完成, 2000))
        当前状态.事实.set('页面地址', 业务页.页面.url())
        当前状态.事实.set('独占期间的锁', await 读取运行锁状态(探针))
        提交附件([{ 类型: '文本', 内容: `页面最终地址 ${业务页.页面.url()}` }])
        return 当前状态
      },
    ),
    离线观察<状态>('确认校验参数被去掉, 页面按普通模式排队等待运行锁', async (当前状态, 提交附件): Promise<void> => {
      let 页面地址 = new URL(z.string().parse(当前状态.事实.get('页面地址')))
      核对(提交附件, '地址里没有校验参数', 页面地址.searchParams.has(校验查询参数名), false)
      核对(提交附件, '独占期间的运行锁', 运行锁状态模式.parse(当前状态.事实.get('独占期间的锁')), {
        独占持有: 1,
        共享持有: 0,
        共享排队: 1,
      })
    }),
    离线行为<状态>('释放独占运行锁', async (当前状态): Promise<状态> => {
      let 探针 = 必需(当前状态.探针, '探针')
      await 探针释放独占运行锁(探针)
      await 等待条件(
        '页面取得共享运行锁',
        async (): Promise<boolean> => (await 读取运行锁状态(探针)).共享持有 === 1,
        20_000,
      )
      当前状态.事实.set('释放后的锁', await 读取运行锁状态(探针))
      return 当前状态
    }),
    离线观察<状态>(
      '确认独占释放后页面取得共享运行锁',
      async (当前状态, 提交附件): Promise<void> => {
        核对(提交附件, '释放后的运行锁', 运行锁状态模式.parse(当前状态.事实.get('释放后的锁')), {
          独占持有: 0,
          共享持有: 1,
          共享排队: 0,
        })
      },
      { 收尾: true },
    ),
  ],
  覆盖验收点们: [验收点们['校验参数不能绕过运行锁']].map((点: 验收点 | undefined): 验收点 => {
    if (点 instanceof 验收点 === false || 业务需求.包含(点) === false)
      throw new Error('流程“普通页面带校验参数不能绕过运行锁”引用了无效的验收点')
    return 点
  }),
})

export default class 导出的需求测试 extends 需求测试 {
  public constructor() {
    super([业务需求], [业务流程], { 使用测试服务: false })
  }
}
