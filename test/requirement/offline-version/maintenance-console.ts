import { 流程, 需求测试, 验收点 } from '../../../src/model/test-requirement'
import {
  登录并读取错误,
  登录并进入首页,
  等待外壳页文字,
  读取外壳页文字,
  重设管理员密码,
  首次安装并进入应用,
} from '../../requirement-support/offline-version/offline-test-app'
import { 组装站点 } from '../../requirement-support/offline-version/offline-test-build'
import {
  核对,
  离线行为,
  离线观察,
  type 离线流程状态,
} from '../../requirement-support/offline-version/offline-test-flow'
import { 读取框架库 } from '../../requirement-support/offline-version/offline-test-page'
import { 静态站点服务 } from '../../requirement-support/offline-version/offline-test-server'
import { 业务需求, 验收点们 } from './index.requirement'

type 状态 = 离线流程状态 & { 原槽id?: string }

let 旧密码 = 'OldPass26!'

function 取引擎(当前状态: 状态): ReturnType<状态['工具']['浏览器']['获得']> {
  return 当前状态.工具.浏览器.获得('用户')
}

function 必需<T>(值: T | undefined, 名称: string): T {
  if (值 === undefined) throw new Error(`流程状态缺少 ${名称}`)
  return 值
}

async function 打开恢复页(当前状态: 状态, 查询串: string = ''): Promise<void> {
  let 引擎 = 取引擎(当前状态)
  await 引擎.导航(new URL(`recovery.html${查询串}`, 当前状态.服务.根地址()).href, { waitUntil: 'domcontentloaded' })
  await 引擎.验证可见(引擎.按角色('heading', { name: '外部备份', exact: true }), { timeout: 20000 })
}

/** 点击 "进入维护台", 在警告里输入确认文字并进入, 等控制台出现 */
async function 进入维护台(当前状态: 状态, 确认文字: string): Promise<void> {
  let 引擎 = 取引擎(当前状态)
  await 引擎.点击(引擎.按角色('button', { name: '进入维护台', exact: true }), { timeout: 10000 })
  await 引擎.输入(引擎.按角色('textbox'), 确认文字, { timeout: 10000 })
  await 引擎.点击(引擎.按角色('button', { name: '进入维护台', exact: true }), { timeout: 10000 })
}

async function 等待维护台就绪(当前状态: 状态): Promise<void> {
  let 引擎 = 取引擎(当前状态)
  await 引擎.验证可见(引擎.按角色('heading', { name: '本地维护台', exact: true }), { timeout: 30000 })
  await 引擎.验证可见(引擎.按角色('button', { name: '写入执行 (先自动快照)', exact: true }), { timeout: 30000 })
}

async function 写入执行(当前状态: 状态, SQL: string): Promise<void> {
  let 引擎 = 取引擎(当前状态)
  await 引擎.输入(引擎.定位('textarea'), SQL, { timeout: 10000 })
  await 引擎.点击(引擎.按角色('button', { name: '写入执行 (先自动快照)', exact: true }), { timeout: 10000 })
  await 等待外壳页文字(引擎, '执行成功', 30000)
}

async function 退出维护台(当前状态: 状态): Promise<void> {
  let 引擎 = 取引擎(当前状态)
  await 引擎.点击(引擎.按角色('button', { name: '退出维护台', exact: true }), { timeout: 10000 })
  // 退出后恢复页重新加载, 维护台消失
  await 引擎.验证可见(引擎.按角色('heading', { name: '外部备份', exact: true }), { timeout: 30000 })
}

let 业务流程 = new 流程<状态>({
  初始化: async (工具): Promise<状态> => {
    let 站点 = await 组装站点({ 版本: '1.0.0' })
    let 服务 = await 静态站点服务.启动(站点)
    return { 工具, 服务 }
  },
  名称: '维护台只能手动进入, 写入前自动快照且可撤回',
  标签们: ['浏览器', '维护台', '安全'],
  测试思路:
    '先用地址参数试图打开维护台, 再在恢复页点击进入并输入错误确认文字, 核对都进不去。输入正确确认文字后在 SQL 面板写入改名, 核对自动生成维护快照槽, 退出后改名生效。再次进入并写入第二次改名, 一键撤回后核对数据回到第二次写入之前, 并核对维护日志记录了整个过程。',
  步骤们: [
    离线行为<状态>('安装 1.0.0, 设置管理员密码并登录', async (当前状态): Promise<状态> => {
      let 引擎 = await 当前状态.工具.浏览器.打开('用户')
      await 首次安装并进入应用(引擎, 当前状态.服务.根地址())
      await 重设管理员密码(引擎, 旧密码)
      await 登录并进入首页(引擎, 当前状态.服务.根地址(), 旧密码)
      let 库 = await 读取框架库(引擎)
      return { ...当前状态, 原槽id: 必需(库.指针?.slotId, '当前槽') }
    }),
    离线行为<状态>('带着各种地址参数打开恢复页', async (当前状态): Promise<状态> => {
      await 打开恢复页(
        当前状态,
        '?maintenance=1&console=1&advanced=1&confirm=%E6%88%91%E4%BA%86%E8%A7%A3%E9%A3%8E%E9%99%A9&sql=DROP%20TABLE%20%22user%22',
      )
      return 当前状态
    }),
    离线观察<状态>('确认地址参数打不开维护台也不会执行任何操作', async (当前状态, 提交附件): Promise<void> => {
      let 引擎 = 取引擎(当前状态)
      let 正文 = await 读取外壳页文字(引擎)
      核对(
        提交附件,
        '页面里没有维护台警告和控制台',
        { 警告: 正文.includes('危险: 本地维护台'), 控制台: 正文.includes('维护会话进行中') },
        { 警告: false, 控制台: false },
      )
      let 库 = await 读取框架库(引擎)
      核对(
        提交附件,
        '没有任何维护记录, 没有新槽',
        { 维护日志数: 库.维护日志们.length, 槽数: 库.槽们.length },
        { 维护日志数: 0, 槽数: 1 },
      )
    }),
    离线行为<状态>('点击进入维护台并输入错误的确认文字', async (当前状态): Promise<状态> => {
      await 进入维护台(当前状态, '随便写点什么')
      await 等待外壳页文字(取引擎(当前状态), '请输入 "我了解风险" 后再进入', 10000)
      return 当前状态
    }),
    离线观察<状态>('确认错误的确认文字进不去', async (当前状态, 提交附件): Promise<void> => {
      let 引擎 = 取引擎(当前状态)
      let 正文 = await 读取外壳页文字(引擎)
      核对(
        提交附件,
        '仍停在警告页, 没有进入控制台',
        { 警告: 正文.includes('危险: 本地维护台'), 控制台: 正文.includes('维护会话进行中') },
        { 警告: true, 控制台: false },
      )
      核对(提交附件, '没有进入记录', (await 读取框架库(引擎)).维护日志们.length, 0)
    }),
    离线行为<状态>('输入正确的确认文字进入维护台并写入改名', async (当前状态): Promise<状态> => {
      let 引擎 = 取引擎(当前状态)
      await 引擎.输入(引擎.按角色('textbox'), '我了解风险', { timeout: 10000 })
      await 引擎.点击(引擎.按角色('button', { name: '进入维护台', exact: true }), { timeout: 10000 })
      await 等待维护台就绪(当前状态)
      await 写入执行(当前状态, `UPDATE "user" SET "name" = 'maint-admin' WHERE "name" = 'admin';`)
      return 当前状态
    }),
    离线观察<状态>('确认写入前自动生成了维护快照槽', async (当前状态, 提交附件): Promise<void> => {
      let 引擎 = 取引擎(当前状态)
      let 正文 = await 等待外壳页文字(引擎, '已保存快照')
      提交附件([
        {
          类型: '文本',
          内容: `维护台提示: ${正文.split('\n').find((行): boolean => 行.includes('已保存快照')) ?? ''}`,
        },
      ])
      let 库 = await 读取框架库(引擎)
      核对(
        提交附件,
        '快照槽与指针',
        {
          槽们: 库.槽们.map((槽): string => `${槽.version}/${槽.reason}`).sort(),
          指针未动: 库.指针?.slotId === 当前状态.原槽id,
        },
        { 槽们: ['1.0.0/维护快照', '1.0.0/首次安装'], 指针未动: true },
      )
    }),
    离线行为<状态>('退出维护台并用新用户名登录', async (当前状态): Promise<状态> => {
      let 引擎 = 取引擎(当前状态)
      await 退出维护台(当前状态)
      await 登录并进入首页(引擎, 当前状态.服务.根地址(), 旧密码, 'maint-admin')
      return 当前状态
    }),
    离线观察<状态>('确认写入已生效, 原用户名已不存在', async (当前状态, 提交附件): Promise<void> => {
      let 引擎 = 取引擎(当前状态)
      await 引擎.验证可见(引擎.按角色('heading', { name: '项目首页', exact: true }), { timeout: 10000 })
      let 错误 = await 登录并读取错误(引擎, 当前状态.服务.根地址(), 旧密码, 'admin')
      提交附件([{ 类型: '文本', 内容: `原用户名登录失败, 页面提示: ${错误}` }])
    }),
    离线行为<状态>('再次进入维护台, 写入第二次改名后一键撤回', async (当前状态): Promise<状态> => {
      let 引擎 = 取引擎(当前状态)
      await 打开恢复页(当前状态)
      await 进入维护台(当前状态, '我了解风险')
      await 等待维护台就绪(当前状态)
      await 写入执行(当前状态, `UPDATE "user" SET "name" = 'maint-admin-2' WHERE "name" = 'maint-admin';`)
      await 引擎.点击(引擎.按角色('button', { name: '一键撤回 (切回快照槽)', exact: true }), { timeout: 10000 })
      await 等待外壳页文字(引擎, '本次会话还没有写入', 30000)
      await 退出维护台(当前状态)
      return 当前状态
    }),
    离线观察<状态>(
      '确认撤回后数据回到第二次写入之前, 维护日志完整',
      async (当前状态, 提交附件): Promise<void> => {
        let 引擎 = 取引擎(当前状态)
        let 库 = await 读取框架库(引擎)
        核对(
          提交附件,
          '维护日志记录了进入, 快照, 撤回和退出',
          ['进入维护台', '维护快照', '撤回', '退出维护台'].map((操作): boolean =>
            库.维护日志们.some((日志): boolean => 日志.operation === 操作),
          ),
          [true, true, true, true],
        )
        核对(提交附件, '三个槽都保留 (原槽, 两个快照)', 库.槽们.length, 3)
        await 登录并进入首页(引擎, 当前状态.服务.根地址(), 旧密码, 'maint-admin')
        let 错误 = await 登录并读取错误(引擎, 当前状态.服务.根地址(), 旧密码, 'maint-admin-2')
        提交附件([{ 类型: '文本', 内容: `第二次改名已被撤回, 页面提示: ${错误}` }], { 并入上一组: true })
      },
      { 收尾: true },
    ),
  ],
  覆盖验收点们: [验收点们['维护台保护']].map((点: 验收点 | undefined): 验收点 => {
    if (点 instanceof 验收点 === false || 业务需求.包含(点) === false)
      throw new Error('流程“维护台只能手动进入, 写入前自动快照且可撤回”引用了无效的验收点')
    return 点
  }),
})

export default class 导出的需求测试 extends 需求测试 {
  public constructor() {
    super([业务需求], [业务流程], { 使用测试服务: false })
  }
}
