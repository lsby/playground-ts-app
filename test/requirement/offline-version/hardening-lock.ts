import { z } from 'zod'
import { 流程, 需求测试, 验收点 } from '../../../src/model/test-requirement'
import {
  提交登录,
  登录并进入首页,
  进入当前版本,
  重设管理员密码,
  首次安装并进入应用,
} from '../../requirement-support/offline-version/offline-test-app'
import { 创建临时目录, type 持久浏览器 } from '../../requirement-support/offline-version/offline-test-browser'
import { 组装站点 } from '../../requirement-support/offline-version/offline-test-build'
import { 启动浏览器, 种子密码 } from '../../requirement-support/offline-version/offline-test-crash'
import {
  核对,
  离线行为,
  离线观察,
  type 离线流程状态,
} from '../../requirement-support/offline-version/offline-test-flow'
import {
  写框架库记录,
  删除框架库槽记录,
  广播升级频道消息,
  探针申请独占运行锁,
  探针释放独占运行锁,
  替换缓存里的版本文件,
  等待条件,
  读取令牌状态,
  读取共享运行锁数,
  读取当前指针,
  读取页面入口脚本,
} from '../../requirement-support/offline-version/offline-test-hardening'
import {
  发起升级,
  在页面求值,
  尝试读取框架库,
  解析地址中的版本,
  读取框架库,
} from '../../requirement-support/offline-version/offline-test-page'
import { 静态站点服务 } from '../../requirement-support/offline-version/offline-test-server'
import { 业务需求, 验收点们 } from './index.requirement'

// 离线版本框架加固后的需求流程: 运行锁先于业务脚本, 令牌代数, 数据库槽被换走后拒绝写入.
// 用持久化的浏览器目录, 方便开多个标签页并直接读写框架库

function 必需<T>(值: T | undefined, 名称: string): T {
  if (值 === undefined) throw new Error(`流程状态缺少 ${名称}`)
  return 值
}

function 有效验收点们(...点们: Array<验收点 | undefined>): 验收点[] {
  return 点们.map((点): 验收点 => {
    if (点 instanceof 验收点 === false || 业务需求.包含(点) === false) throw new Error('加固流程引用了无效的验收点')
    return 点
  })
}

// ---------------------------------------------------------------------------------------------------------------------
// 流程 1: 运行锁先于业务脚本, 令牌代数, 数据库槽被换走后拒绝写入
// ---------------------------------------------------------------------------------------------------------------------

type 锁状态 = 离线流程状态 & {
  站点们: { 一点零: string; 一点一: string }
  浏览器?: 持久浏览器
  事实: Map<string, unknown>
}

function 取事实<T>(状态值: Readonly<锁状态>, 键: string, 模式: z.ZodType<T>): T {
  return 模式.parse(状态值.事实.get(键))
}

let 卡住的模块 = 'await new Promise(() => {});\n'

let 锁与令牌流程 = new 流程<锁状态>({
  初始化: async (工具): Promise<锁状态> => {
    let 一点零 = await 组装站点({ 版本: '1.0.0' })
    let 一点一 = await 组装站点({ 版本: '1.1.0' })
    let 服务 = await 静态站点服务.启动(一点零)
    return { 工具, 服务, 站点们: { 一点零, 一点一 }, 事实: new Map() }
  },
  名称: '运行锁先于业务脚本, 令牌代数与槽切换后拒绝写入',
  标签们: ['浏览器', '运行锁', '登录令牌', '多标签页'],
  测试思路:
    '用持久化浏览器目录。先安装 1.0.0, 登录并核对令牌代数等于指针的 switchedAt, 刷新后仍登录。再直接改写指针的 switchedAt (模拟切换页在清除令牌之前崩溃) 同时打开 3 个标签页, 核对全部回到登录页, 令牌和代数都被清除。然后把 1.0.0 登录页的业务脚本换成永不结束的模块, 让页面卡在业务代码启动之前, 核对此时页面已持有共享运行锁; 广播请退出, 升级取消, 版本已切换, 核对锁被释放, 重新取得, 页面刷新; 还原脚本后页面启动, 仍只持有一把锁。再让页面卡住并真实升级到 1.1.0, 核对升级不被它阻塞且它自动落到 1.1.0。最后在启动完成的页面里把当前指针换到另一个槽, 核对页面的下一次本地接口请求被拒绝并刷新。',
  步骤们: [
    离线行为<锁状态>(
      '安装 1.0.0, 设置密码并登录, 刷新后确认仍在登录状态',
      async (当前状态, 提交附件): Promise<锁状态> => {
        let 浏览器 = await 启动浏览器(创建临时目录('hardening-lock'), '加固: 运行锁与令牌', { 带钩子: false })
        当前状态.浏览器 = 浏览器
        let 根 = 当前状态.服务.根地址()
        let 引擎 = 浏览器.引擎
        await 首次安装并进入应用(引擎, 根, { 已注入脚本: true })
        await 重设管理员密码(引擎, 种子密码)
        await 登录并进入首页(引擎, 根, 种子密码)
        let 指针 = await 读取当前指针(引擎)
        let 令牌 = await 读取令牌状态(引擎)
        当前状态.事实.set('登录后', { 令牌, switchedAt: 指针.switchedAt })
        await 进入当前版本(引擎, 根, '1.0.0')
        await 引擎.验证可见(引擎.按角色('heading', { name: '项目首页', exact: true }), { timeout: 20_000 })
        当前状态.事实.set('刷新后令牌', await 读取令牌状态(引擎))
        提交附件([
          {
            类型: '文本',
            内容: `登录后令牌状态 ${JSON.stringify(令牌)}, 当前指针 switchedAt ${String(指针.switchedAt)}`,
          },
        ])
        return 当前状态
      },
    ),
    离线观察<锁状态>(
      '确认令牌记下了当前指针的 switchedAt 作为代数, 普通刷新不会误清令牌',
      async (当前状态, 提交附件): Promise<void> => {
        let 登录后 = 取事实(
          当前状态,
          '登录后',
          z.object({ 令牌: z.object({ 有令牌: z.boolean(), 代数: z.string().nullable() }), switchedAt: z.number() }),
        )
        核对(提交附件, '登录后的令牌与代数', { ...登录后.令牌 }, { 有令牌: true, 代数: String(登录后.switchedAt) })
        核对(提交附件, '刷新后仍保留同一份令牌与代数', 当前状态.事实.get('刷新后令牌'), {
          有令牌: true,
          代数: String(登录后.switchedAt),
        })
      },
    ),
    离线行为<锁状态>(
      '指针被改写 (切换页没来得及清令牌), 同时打开 3 个标签页',
      async (当前状态, 提交附件): Promise<锁状态> => {
        let 浏览器 = 必需(当前状态.浏览器, '浏览器')
        let 根 = 当前状态.服务.根地址()
        let 探针 = await 浏览器.新开页面()
        await 探针.页面.goto(`${当前状态.服务.源()}/probe`, { waitUntil: 'domcontentloaded' })
        let 旧指针 = await 读取当前指针(探针.引擎)
        let 新指针 = { ...旧指针, switchedAt: 旧指针.switchedAt + 5000 }
        await 写框架库记录(探针.引擎, { 表: 'kv', 键: 'current', 值: 新指针 })
        当前状态.事实.set('新switchedAt', 新指针.switchedAt)
        // 原来的应用页面 (带着内存里的令牌) 关掉, 然后同时打开 3 个新标签页, 它们几乎同时启动并读取 localStorage 里的旧令牌
        await 浏览器.页面().close({ runBeforeUnload: false })
        let 页面们 = await Promise.all([浏览器.新开页面(), 浏览器.新开页面(), 浏览器.新开页面()])
        await Promise.all(
          页面们.map((项) => 项.页面.goto(根, { waitUntil: 'commit' }).catch((): undefined => undefined)),
        )
        let 结果们: Array<{ 地址版本: string | undefined; 在登录页: boolean }> = []
        for (let 项 of 页面们) {
          await 等待条件(
            '标签页进入登录页',
            (): Promise<boolean> => Promise.resolve(项.页面.url().includes('/login.html')),
            40_000,
          )
          await 项.引擎.验证可见(项.引擎.按角色('button', { name: '登录', exact: true }), { timeout: 20_000 })
          结果们.push({ 地址版本: 解析地址中的版本(项.页面.url()), 在登录页: 项.页面.url().includes('/login.html') })
        }
        当前状态.事实.set('三个标签页', 结果们)
        当前状态.事实.set('清除后令牌', await 读取令牌状态(探针.引擎))
        浏览器.设为当前页(页面们[0].页面)
        await 探针.页面.close()
        for (let 项 of 页面们.slice(1)) await 项.页面.close()
        提交附件([
          {
            类型: '文本',
            内容: '决策说明\n没有改动令牌: 只把当前指针的 switchedAt 改成新值, 等价于 "指针事务已提交, 但切换页在清除令牌前崩溃" 之后同时恢复了多个标签页。',
          },
        ])
        return 当前状态
      },
    ),
    离线观察<锁状态>('确认 3 个标签页都被带到登录页, 令牌和代数都被清除', async (当前状态, 提交附件): Promise<void> => {
      核对(
        提交附件,
        '3 个标签页都在 1.0.0 的登录页',
        取事实(当前状态, '三个标签页', z.array(z.object({ 地址版本: z.string().optional(), 在登录页: z.boolean() }))),
        [1, 2, 3].map(() => ({ 地址版本: '1.0.0', 在登录页: true })),
      )
      核对(提交附件, '令牌与代数都被清除', 当前状态.事实.get('清除后令牌'), { 有令牌: false, 代数: null })
    }),
    离线行为<锁状态>('重新登录后令牌代数更新为新指针的 switchedAt', async (当前状态, 提交附件): Promise<锁状态> => {
      let 浏览器 = 必需(当前状态.浏览器, '浏览器')
      let 引擎 = 浏览器.引擎
      await 提交登录(引擎, 'admin', 种子密码)
      await 引擎.验证可见(引擎.按角色('heading', { name: '项目首页', exact: true }), { timeout: 20_000 })
      当前状态.事实.set('重新登录后', await 读取令牌状态(引擎))
      提交附件([{ 类型: '文本', 内容: '重新登录完成' }])
      return 当前状态
    }),
    离线观察<锁状态>('确认新代数等于被改写后的 switchedAt', async (当前状态, 提交附件): Promise<void> => {
      核对(提交附件, '重新登录后的令牌代数', 当前状态.事实.get('重新登录后'), {
        有令牌: true,
        代数: String(取事实(当前状态, '新switchedAt', z.number())),
      })
    }),
    离线行为<锁状态>(
      '把登录页业务脚本换成永不结束的模块, 打开页面并观察运行锁',
      async (当前状态, 提交附件): Promise<锁状态> => {
        let 浏览器 = 必需(当前状态.浏览器, '浏览器')
        let 根 = 当前状态.服务.根地址()
        let 脚本 = 读取页面入口脚本(当前状态.站点们.一点零, '1.0.0', 'login.html', 'login')
        当前状态.事实.set('登录页脚本', 脚本)
        let 当前页 = 浏览器.页面()
        await 替换缓存里的版本文件(浏览器.引擎, '1.0.0', 脚本.路径, 卡住的模块)
        // 退出登录状态的页面: 清掉令牌, 让根地址落到登录页
        await 在页面求值(浏览器.引擎, `() => { localStorage.clear(); return true }`, z.literal(true))
        let 探针 = await 浏览器.新开页面()
        await 探针.页面.goto(`${当前状态.服务.源()}/probe`, { waitUntil: 'domcontentloaded' })
        await 当前页.close({ runBeforeUnload: false })
        let 业务页 = await 浏览器.新开页面()
        await 业务页.页面.goto(根, { waitUntil: 'commit' })
        await 等待条件(
          '卡住的页面落到登录页',
          (): Promise<boolean> => Promise.resolve(业务页.页面.url().includes('/login.html')),
        )
        await 等待条件('页面持有共享运行锁', async (): Promise<boolean> => (await 读取共享运行锁数(探针.引擎)) === 1)
        当前状态.事实.set('业务页地址版本', 解析地址中的版本(业务页.页面.url()))
        当前状态.事实.set('卡住时锁数', await 读取共享运行锁数(探针.引擎))
        // 业务代码没有启动: 页面里没有任何业务元素
        当前状态.事实.set(
          '卡住时有登录按钮',
          (await 业务页.引擎.按角色('button', { name: '登录', exact: true }).count()) > 0,
        )
        // 广播 请退出 -> 锁被释放. 和升级页一样先申请独占锁, 页面放锁后重新排队会排在独占请求后面
        await 探针申请独占运行锁(探针.引擎)
        await 广播升级频道消息(探针.引擎, { type: '请退出', journalId: 'hardening-test' })
        await 等待条件(
          '收到请退出后释放运行锁',
          async (): Promise<boolean> => (await 读取共享运行锁数(探针.引擎)) === 0,
          10_000,
        )
        当前状态.事实.set('请退出后锁数', await 读取共享运行锁数(探针.引擎))
        // 广播 升级取消 -> 重新取得. 升级页取消时会先放掉独占锁
        await 探针释放独占运行锁(探针.引擎)
        await 广播升级频道消息(探针.引擎, { type: '升级取消', journalId: 'hardening-test', message: '测试取消' })
        await 等待条件(
          '升级取消后重新取得运行锁',
          async (): Promise<boolean> => (await 读取共享运行锁数(探针.引擎)) === 1,
          10_000,
        )
        当前状态.事实.set('升级取消后锁数', await 读取共享运行锁数(探针.引擎))
        // 广播 版本已切换 -> 页面刷新 (页面里放的标记会消失), 刷新后重新取得锁
        await 在页面求值(业务页.引擎, `() => { window.__加固标记 = 1; return true }`, z.literal(true))
        await 广播升级频道消息(探针.引擎, { type: '版本已切换', version: '1.0.0' })
        await 等待条件(
          '收到版本已切换后页面刷新',
          async (): Promise<boolean> =>
            (await 在页面求值(业务页.引擎, `() => window.__加固标记 === undefined`, z.boolean())) === true,
          15_000,
        )
        await 等待条件(
          '刷新后重新取得运行锁',
          async (): Promise<boolean> => (await 读取共享运行锁数(探针.引擎)) === 1,
          15_000,
        )
        当前状态.事实.set('刷新后锁数', await 读取共享运行锁数(探针.引擎))
        // 还原脚本, 刷新页面, 业务代码启动
        await 替换缓存里的版本文件(探针.引擎, '1.0.0', 脚本.路径, 脚本.内容)
        await 业务页.页面.reload({ waitUntil: 'domcontentloaded' })
        await 业务页.引擎.验证可见(业务页.引擎.按角色('button', { name: '登录', exact: true }), { timeout: 30_000 })
        await 等待条件(
          '启动后仍然只持有一把锁',
          async (): Promise<boolean> => (await 读取共享运行锁数(探针.引擎)) === 1,
          10_000,
        )
        // 多等一会儿: 如果管理器是重新申请而不是接管, 这里会出现第二把锁
        await new Promise<void>((完成): void => void setTimeout(完成, 1500))
        当前状态.事实.set('启动后锁数', await 读取共享运行锁数(探针.引擎))
        await 探针.页面.close()
        浏览器.设为当前页(业务页.页面)
        提交附件([
          {
            类型: '文本',
            内容: '决策说明\n业务脚本换成 "await new Promise(() => {})" 的模块: HTML 已经加载并执行了启动器注入的内联脚本, 但业务代码永远不会启动。',
          },
        ])
        return 当前状态
      },
    ),
    离线观察<锁状态>(
      '确认业务代码启动前页面已持有运行锁, 三种广播的反应正确, 接管后仍只有一把锁',
      async (当前状态, 提交附件): Promise<void> => {
        核对(
          提交附件,
          '业务代码没有启动时的锁数与页面',
          {
            版本: 当前状态.事实.get('业务页地址版本'),
            锁数: 当前状态.事实.get('卡住时锁数'),
            有登录按钮: 当前状态.事实.get('卡住时有登录按钮'),
          },
          { 版本: '1.0.0', 锁数: 1, 有登录按钮: false },
        )
        核对(
          提交附件,
          '请退出后释放, 升级取消后重新取得, 版本已切换后刷新并重新取得',
          {
            请退出后: 当前状态.事实.get('请退出后锁数'),
            升级取消后: 当前状态.事实.get('升级取消后锁数'),
            版本已切换刷新后: 当前状态.事实.get('刷新后锁数'),
          },
          { 请退出后: 0, 升级取消后: 1, 版本已切换刷新后: 1 },
        )
        核对(提交附件, '业务代码启动后仍然只持有一把锁 (接管而不是重新申请)', 当前状态.事实.get('启动后锁数'), 1)
      },
    ),
    离线行为<锁状态>('页面卡在业务脚本之前时升级到 1.1.0', async (当前状态, 提交附件): Promise<锁状态> => {
      let 浏览器 = 必需(当前状态.浏览器, '浏览器')
      let 根 = 当前状态.服务.根地址()
      let 脚本 = 取事实(当前状态, '登录页脚本', z.object({ 路径: z.string(), 内容: z.string() }))
      let 业务页 = 浏览器.页面()
      let 探针 = await 浏览器.新开页面()
      await 探针.页面.goto(`${当前状态.服务.源()}/probe`, { waitUntil: 'domcontentloaded' })
      await 替换缓存里的版本文件(探针.引擎, '1.0.0', 脚本.路径, 卡住的模块)
      await 业务页.reload({ waitUntil: 'commit' })
      await 等待条件('页面卡住且持有锁', async (): Promise<boolean> => (await 读取共享运行锁数(探针.引擎)) === 1)
      当前状态.服务.切换站点(当前状态.站点们.一点一)
      await 发起升级(探针.引擎, 根, '1.1.0', false)
      await 等待条件(
        '升级提交 (指针到 1.1.0)',
        async (): Promise<boolean> => (await 尝试读取框架库(探针.引擎))?.指针?.version === '1.1.0',
        120_000,
      )
      await 等待条件(
        '卡住的页面自动刷新到 1.1.0',
        (): Promise<boolean> => Promise.resolve(解析地址中的版本(业务页.url()) === '1.1.0'),
        30_000,
      )
      await 业务页.waitForLoadState('load', { timeout: 30_000 })
      await 探针.页面.close()
      当前状态.事实.set('升级后页面版本', 解析地址中的版本(业务页.url()))
      当前状态.事实.set('升级后指针版本', (await 读取框架库(浏览器.引擎)).指针?.version)
      提交附件([
        {
          类型: '文本',
          内容: '决策说明\n页面卡在业务脚本之前 (内联脚本已持有运行锁), 升级的 "请退出" 由内联脚本响应并释放锁, 升级提交后 "版本已切换" 让它刷新。若页面此时没有锁, 升级也能提交, 但页面不会刷新, 会一直停在旧版本。',
        },
      ])
      return 当前状态
    }),
    离线观察<锁状态>('确认升级没有被未就绪的页面阻塞, 页面落到了 1.1.0', async (当前状态, 提交附件): Promise<void> => {
      核对(
        提交附件,
        '升级提交后的页面版本与指针版本',
        { 页面: 当前状态.事实.get('升级后页面版本'), 指针: 当前状态.事实.get('升级后指针版本') },
        { 页面: '1.1.0', 指针: '1.1.0' },
      )
    }),
    离线行为<锁状态>(
      '启动完成的页面里把当前指针换到另一个槽, 再发起一次本地接口请求',
      async (当前状态, 提交附件): Promise<锁状态> => {
        let 浏览器 = 必需(当前状态.浏览器, '浏览器')
        let 引擎 = 浏览器.引擎
        await 引擎.验证可见(引擎.按角色('button', { name: '登录', exact: true }), { timeout: 30_000 })
        let 探针 = await 浏览器.新开页面()
        await 探针.页面.goto(`${当前状态.服务.源()}/probe`, { waitUntil: 'domcontentloaded' })
        let 原指针 = await 读取当前指针(探针.引擎)
        let 假槽id = crypto.randomUUID()
        await 写框架库记录(探针.引擎, {
          表: 'slots',
          值: {
            id: 假槽id,
            fileName: `slot-${假槽id.replaceAll('-', '')}.db`,
            version: '1.1.0',
            createdAt: Date.now(),
            reason: '空数据库',
          },
        })
        await 写框架库记录(探针.引擎, {
          表: 'kv',
          键: 'current',
          值: { ...原指针, slotId: 假槽id, switchedAt: 原指针.switchedAt + 9000 },
        })
        await 在页面求值(引擎, `() => { window.__加固标记 = 1; return true }`, z.literal(true))
        // 页面此前没有收到任何退出通知 (模拟页面被挂起错过了通知): 点登录会发一次本地接口请求
        await 引擎.输入(引擎.按角色('textbox', { name: '用户名', exact: true }), 'admin', { timeout: 10_000 })
        await 引擎.输入(引擎.按角色('textbox', { name: '密码', exact: true }), 种子密码, { timeout: 10_000 })
        await 引擎.点击(引擎.按角色('button', { name: '登录', exact: true }), { timeout: 10_000 })
        let 已刷新 = false
        await 等待条件(
          '页面因槽被换走而刷新',
          async (): Promise<boolean> => {
            已刷新 = (await 在页面求值(引擎, `() => window.__加固标记 === undefined`, z.boolean())) === true
            return 已刷新
          },
          30_000,
        )
        当前状态.事实.set('已刷新', 已刷新)
        // 还原: 指针换回原槽, 删掉假槽记录 (它的数据库文件是没有记录的残留, 会被清理)
        await 写框架库记录(探针.引擎, { 表: 'kv', 键: 'current', 值: 原指针 })
        await 删除框架库槽记录(探针.引擎, 假槽id)
        await 探针.页面.close()
        提交附件([
          {
            类型: '文本',
            内容: `决策说明\n把当前指针的 slotId 改成一个假槽 ${假槽id.slice(0, 8)}, 页面里的 API Worker 仍开着原槽。点登录发出的本地接口请求在 Worker 里发现指针已不是自己打开的槽, 返回 "已切换" 并让页面刷新; 没有写入原槽。`,
          },
        ])
        return 当前状态
      },
    ),
    离线观察<锁状态>(
      '确认请求被拒绝并触发了页面刷新',
      async (当前状态, 提交附件): Promise<void> => {
        核对(提交附件, '页面刷新了', 当前状态.事实.get('已刷新'), true)
      },
      { 收尾: true },
    ),
  ],
  覆盖验收点们: 有效验收点们(验收点们['业务页面先持有运行锁'], 验收点们['令牌代数']),
})

export default class 导出的需求测试 extends 需求测试 {
  public constructor() {
    super([业务需求], [锁与令牌流程], { 使用测试服务: false })
  }
}
