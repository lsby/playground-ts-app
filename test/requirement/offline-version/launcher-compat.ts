import { z } from 'zod'
import { 项目标识 } from '../../../src/app/meta-info'
import { 流程, 需求测试, 验收点 } from '../../../src/model/test-requirement'
import {
  登录并进入首页,
  等待外壳页文字,
  进入当前版本,
  退出登录,
  重设管理员密码,
  首次安装并进入应用,
} from '../../requirement-support/offline-version/offline-test-app'
import { 创建临时目录, 持久浏览器 } from '../../requirement-support/offline-version/offline-test-browser'
import { 组装站点 } from '../../requirement-support/offline-version/offline-test-build'
import { 启动浏览器, 等待升级完成 } from '../../requirement-support/offline-version/offline-test-crash'
import {
  核对,
  离线行为,
  离线观察,
  type 离线流程状态,
} from '../../requirement-support/offline-version/offline-test-flow'
import {
  旧启动器提交们,
  构建旧版站点们,
  type 旧版站点们,
} from '../../requirement-support/offline-version/offline-test-legacy'
import {
  发起升级,
  发起回退,
  在页面求值,
  解析地址中的版本,
  读取框架库,
} from '../../requirement-support/offline-version/offline-test-page'
import { 静态站点服务 } from '../../requirement-support/offline-version/offline-test-server'
import { 业务需求, 验收点们 } from './index.requirement'

// 启动器兼容测试: 新启动器必须能读懂旧启动器留下的数据 (设计稿第 4 节). 对 旧启动器提交们 里的每个提交各跑一遍:
// 用那个提交自己的构建脚本构建旧版启动器和外壳, 用旧版安装, 写入数据, 升级一次, 留下多个槽;
// 再把服务器换成当前代码构建的新启动器和新版本 (1.2.0), 核对新启动器激活前后和之后的各种操作

let 第一密码 = 'OldPass26!'
let 第二密码 = 'NewPass26!'

type 注册状态 = { 有激活: boolean; 有等待: boolean; 有安装中: boolean }
type 兼容事实 = {
  外壳缓存们: string[]
  版本缓存们: string[]
  // 版本登记里的 cacheName (旧启动器留下的登记没有, 为 null)
  登记缓存们: string[]
  指针版本: string | undefined
  指针槽: string | undefined
  槽们: string[]
  版本们: string[]
}

type 状态 = 离线流程状态 & {
  新站点: string
  旧站点们: Map<string, 旧版站点们>
  浏览器?: 持久浏览器
  事实们: Map<string, 兼容事实>
  槽id们: Map<string, string>
  新启动器等待期间的数据?: { 回退后版本: string | undefined; 切回后版本: string | undefined }
}

function 必需<T>(值: T | undefined, 名称: string): T {
  if (值 === undefined) throw new Error(`流程状态缺少 ${名称}`)
  return 值
}

function 取浏览器(当前状态: 状态): 持久浏览器 {
  return 必需(当前状态.浏览器, '浏览器')
}

async function 读取注册状态(引擎: Parameters<typeof 在页面求值>[0]): Promise<注册状态> {
  return await 在页面求值(
    引擎,
    `async () => {
      let 注册 = await navigator.serviceWorker.getRegistration()
      return { 有激活: 注册 !== undefined && 注册.active !== null, 有等待: 注册 !== undefined && 注册.waiting !== null, 有安装中: 注册 !== undefined && 注册.installing !== null }
    }`,
    z.object({ 有激活: z.boolean(), 有等待: z.boolean(), 有安装中: z.boolean() }).strict(),
  )
}

async function 读取兼容事实(引擎: Parameters<typeof 在页面求值>[0]): Promise<兼容事实> {
  let 库 = await 读取框架库(引擎)
  return {
    外壳缓存们: 库.缓存名们.filter((名): boolean => 名.startsWith(`${项目标识}-shell-`)).sort(),
    版本缓存们: 库.缓存名们.filter((名): boolean => 名.startsWith(`${项目标识}-app-`)).sort(),
    登记缓存们: 库.登记缓存们.map((项): string => `${项.version}=${项.cacheName}`).sort(),
    指针版本: 库.指针?.version,
    指针槽: 库.指针?.slotId,
    槽们: 库.槽们.map((槽): string => `${槽.version}/${槽.reason}`).sort(),
    版本们: [...库.版本们].sort(),
  }
}

/** 回退到另一个版本的槽 (从当前版本页面发起), 等待落到目标版本的登录页 */
async function 回退并等待(浏览器: 持久浏览器, 站点根: string, 槽id: string, 目标版本: string): Promise<void> {
  await 发起回退(浏览器.引擎, 站点根, 槽id)
  await 浏览器.引擎.等待地址(`**/v/${目标版本}/login.html**`, { timeout: 60_000, waitUntil: 'load' })
}

function 兼容步骤们(提交: string): Array<ReturnType<typeof 离线行为<状态>> | ReturnType<typeof 离线观察<状态>>> {
  let 标签 = `旧启动器 ${提交}`
  return [
    离线行为<状态>(`${标签}: 用旧版安装, 写入数据, 升级一次并改数据`, async (当前状态, 提交附件): Promise<状态> => {
      let 旧 = 必需(当前状态.旧站点们.get(提交), '旧站点')
      let 根 = 当前状态.服务.根地址()
      当前状态.服务.切换站点(必需(旧.站点['1.0.0'], '旧 1.0.0 站点'))
      let 浏览器 = await 启动浏览器(创建临时目录('compat'), `启动器兼容 ${提交}`, { 带钩子: false, 精简脚本: true })
      当前状态.浏览器 = 浏览器
      let 引擎 = 浏览器.引擎
      await 首次安装并进入应用(引擎, 根, { 已注入脚本: true })
      await 重设管理员密码(引擎, 第一密码)
      await 登录并进入首页(引擎, 根, 第一密码)
      当前状态.槽id们.set(`${提交}/1.0.0`, 必需((await 读取框架库(引擎)).指针?.slotId, '旧版首次安装的槽'))
      // 旧版发布 1.1.0 并升级 (旧启动器的升级状态机), 在新槽里把密码改成第二个
      当前状态.服务.切换站点(必需(旧.站点['1.1.0'], '旧 1.1.0 站点'))
      await 发起升级(引擎, 根, '1.1.0', false)
      await 等待升级完成(浏览器, '1.1.0')
      await 登录并进入首页(引擎, 根, 第一密码)
      await 退出登录(引擎)
      await 重设管理员密码(引擎, 第二密码)
      await 登录并进入首页(引擎, 根, 第二密码)
      当前状态.槽id们.set(`${提交}/1.1.0`, 必需((await 读取框架库(引擎)).指针?.slotId, '旧版升级后的槽'))
      当前状态.事实们.set(`${提交}/旧版`, await 读取兼容事实(引擎))
      提交附件([
        {
          类型: '文本',
          内容: `旧版站点由提交 ${旧.提交} 的源码构建 (git archive, 该提交自己的构建脚本)。旧版先装 1.0.0 (密码 ${第一密码}), 升级到 1.1.0 后把密码改成 ${第二密码}, 两个槽里的数据不同。`,
        },
      ])
      return 当前状态
    }),
    离线观察<状态>(`${标签}: 确认旧版留下了两个版本和两个槽`, async (当前状态, 提交附件): Promise<void> => {
      let 事实 = 必需(当前状态.事实们.get(`${提交}/旧版`), '旧版事实')
      核对(
        提交附件,
        '旧版的指针, 槽和版本登记',
        { 指针版本: 事实.指针版本, 槽们: 事实.槽们, 版本们: 事实.版本们, 外壳缓存数: 事实.外壳缓存们.length },
        {
          指针版本: '1.1.0',
          槽们: ['1.0.0/首次安装', '1.1.0/升级迁移结果'],
          版本们: ['1.0.0', '1.1.0'],
          外壳缓存数: 1,
        },
      )
    }),
    离线行为<状态>(`${标签}: 服务器换成新启动器, 旧页面保持打开`, async (当前状态, 提交附件): Promise<状态> => {
      let 浏览器 = 取浏览器(当前状态)
      当前状态.服务.切换站点(当前状态.新站点)
      // 页面仍开着: 让浏览器检查启动器更新. 外壳指纹变了, 新启动器会安装并等待旧页面全部关闭
      await 在页面求值(
        浏览器.引擎,
        `() => navigator.serviceWorker.getRegistration().then((注册) => 注册.update().then(() => true))`,
        z.literal(true),
      )
      await 浏览器.引擎.断言
        .poll(async (): Promise<boolean> => (await 读取注册状态(浏览器.引擎)).有等待, {
          timeout: 60_000,
          message: '新启动器没有进入等待激活状态',
          intervals: [300],
        })
        .toBe(true)
      当前状态.事实们.set(`${提交}/等待中`, await 读取兼容事实(浏览器.引擎))
      提交附件([
        {
          类型: '文本',
          内容: '新启动器已安装 (自己的外壳缓存), 因为旧页面还开着, 它在等待激活; 此时仍由旧启动器服务页面。',
        },
      ])
      return 当前状态
    }),
    离线观察<状态>(
      `${标签}: 确认新启动器等待期间旧启动器照常工作, 数据不受影响`,
      async (当前状态, 提交附件): Promise<void> => {
        let 浏览器 = 取浏览器(当前状态)
        let 根 = 当前状态.服务.根地址()
        let 等待中 = 必需(当前状态.事实们.get(`${提交}/等待中`), '等待中事实')
        let 旧版 = 必需(当前状态.事实们.get(`${提交}/旧版`), '旧版事实')
        提交附件([
          {
            类型: '文本',
            内容: `旧版外壳缓存: ${JSON.stringify(旧版.外壳缓存们)}\n等待期间外壳缓存: ${JSON.stringify(等待中.外壳缓存们)}\n旧版版本缓存: ${JSON.stringify(旧版.版本缓存们)}\n等待期间版本缓存: ${JSON.stringify(等待中.版本缓存们)}`,
          },
        ])
        核对(
          提交附件,
          '新旧两份外壳缓存并存, 数据没有被动',
          {
            外壳缓存数: 等待中.外壳缓存们.length,
            含旧外壳: 旧版.外壳缓存们.every((名): boolean => 等待中.外壳缓存们.includes(名)),
            指针版本: 等待中.指针版本,
            指针槽不变: 等待中.指针槽 === 旧版.指针槽,
            槽们: 等待中.槽们,
          },
          {
            外壳缓存数: 2,
            含旧外壳: true,
            指针版本: '1.1.0',
            指针槽不变: true,
            槽们: ['1.0.0/首次安装', '1.1.0/升级迁移结果'],
          },
        )
        let 状态值 = await 读取注册状态(浏览器.引擎)
        核对(
          提交附件,
          '新启动器仍在等待, 旧启动器仍是激活的',
          { 有激活: 状态值.有激活, 有等待: 状态值.有等待 },
          { 有激活: true, 有等待: true },
        )
        // 旧启动器照常工作: 刷新页面由旧启动器服务, 数据可用; 用它的回退 (恢复页) 切到旧槽再切回, 数据对应
        await 进入当前版本(浏览器.引擎, 根, '1.1.0')
        await 登录并进入首页(浏览器.引擎, 根, 第二密码)
        let 旧槽 = 必需(当前状态.槽id们.get(`${提交}/1.0.0`), '旧槽')
        let 新槽 = 必需(当前状态.槽id们.get(`${提交}/1.1.0`), '新槽')
        await 回退并等待(浏览器, 根, 旧槽, '1.0.0')
        await 登录并进入首页(浏览器.引擎, 根, 第一密码)
        await 回退并等待(浏览器, 根, 新槽, '1.1.0')
        await 登录并进入首页(浏览器.引擎, 根, 第二密码)
        核对(
          提交附件,
          '等待期间旧启动器完成了一次回退和切回, 数据对应各自的槽',
          解析地址中的版本(浏览器.引擎.获得地址()),
          '1.1.0',
        )
        核对(提交附件, '新启动器仍在等待', (await 读取注册状态(浏览器.引擎)).有等待, true)
        let 之后 = await 读取兼容事实(浏览器.引擎)
        核对(
          提交附件,
          '槽, 版本登记没有变化',
          { 槽们: 之后.槽们, 版本们: 之后.版本们 },
          { 槽们: 旧版.槽们, 版本们: 旧版.版本们 },
        )
      },
    ),
    离线行为<状态>(`${标签}: 关闭所有页面, 新启动器激活, 重新打开应用`, async (当前状态, 提交附件): Promise<状态> => {
      let 浏览器 = 取浏览器(当前状态)
      let 根 = 当前状态.服务.根地址()
      // 先开一个作用域之外的探针页 (不受启动器控制, 不阻止新启动器激活), 再关闭应用页面
      let 探针 = await 浏览器.新开页面()
      await 探针.页面.goto(`${当前状态.服务.源()}/probe`, { waitUntil: 'domcontentloaded' })
      await 浏览器.页面().close({ runBeforeUnload: false })
      await 探针.引擎.断言
        .poll(
          async (): Promise<boolean> => {
            let 事实 = await 读取兼容事实(探针.引擎)
            let 注册 = await 在页面求值(
              探针.引擎,
              `async () => { let 注册 = await navigator.serviceWorker.getRegistration(${JSON.stringify(根)}); return 注册 !== undefined && 注册.waiting === null && 注册.active !== null }`,
              z.boolean(),
            )
            return 注册 && 事实.外壳缓存们.length === 1
          },
          { timeout: 60_000, message: '新启动器没有激活并清理旧外壳缓存', intervals: [300] },
        )
        .toBe(true)
      当前状态.事实们.set(`${提交}/激活后`, await 读取兼容事实(探针.引擎))
      // 之后都用这个标签页: 在同一标签里重新打开应用
      浏览器.设为当前页(探针.页面)
      let 引擎 = 浏览器.引擎
      await 进入当前版本(引擎, 根, '1.1.0')
      await 登录并进入首页(引擎, 根, 第二密码)
      提交附件([
        {
          类型: '图片',
          内容类型: 'image/png',
          内容: (await 浏览器.截图()).toString('base64'),
          说明: '新启动器激活后重新打开的应用 (旧业务版本 1.1.0, 旧数据)',
        },
      ])
      当前状态.事实们.set(`${提交}/重开后`, await 读取兼容事实(引擎))
      return 当前状态
    }),
    离线观察<状态>(
      `${标签}: 确认新启动器读懂了旧数据 (指针, 槽, 登记, 版本缓存), 旧外壳缓存被清理`,
      async (当前状态, 提交附件): Promise<void> => {
        let 旧版 = 必需(当前状态.事实们.get(`${提交}/旧版`), '旧版事实')
        let 激活后 = 必需(当前状态.事实们.get(`${提交}/激活后`), '激活后事实')
        let 等待中 = 必需(当前状态.事实们.get(`${提交}/等待中`), '等待中事实')
        let 重开后 = 必需(当前状态.事实们.get(`${提交}/重开后`), '重开后事实')
        核对(
          提交附件,
          '激活后: 旧外壳缓存被清理, 只剩新外壳缓存',
          {
            外壳缓存数: 激活后.外壳缓存们.length,
            是新缓存: 等待中.外壳缓存们.filter((名): boolean => 旧版.外壳缓存们.includes(名) === false),
          },
          { 外壳缓存数: 1, 是新缓存: 激活后.外壳缓存们 },
        )
        核对(
          提交附件,
          '指针, 槽, 登记, 版本缓存与旧版留下的完全一致',
          {
            指针版本: 重开后.指针版本,
            指针槽: 重开后.指针槽,
            槽们: 重开后.槽们,
            版本们: 重开后.版本们,
            版本缓存们: 重开后.版本缓存们,
          },
          {
            指针版本: 旧版.指针版本,
            指针槽: 旧版.指针槽,
            槽们: 旧版.槽们,
            版本们: 旧版.版本们,
            版本缓存们: 旧版.版本缓存们,
          },
        )
        核对(
          提交附件,
          '启动器协议升级: 旧登记原来没有 cacheName, 新启动器激活后补上了按旧规则推导的缓存名 (指向旧启动器留下的缓存)',
          { 升级前: 旧版.登记缓存们, 升级后: 重开后.登记缓存们 },
          {
            升级前: 旧版.版本们.map((版本): string => `${版本}=null`),
            升级后: 旧版.版本们.map((版本): string => `${版本}=${项目标识}-app-${版本}`),
          },
        )
        核对(提交附件, '用旧版里设置的密码登录成功 (进入了首页)', true, true)
      },
    ),
    离线行为<状态>(`${标签}: 断网使用旧版本, 并在恢复页回退再切回`, async (当前状态, 提交附件): Promise<状态> => {
      let 浏览器 = 取浏览器(当前状态)
      let 根 = 当前状态.服务.根地址()
      await 当前状态.服务.停止()
      // 断网: 后续都不会访问服务器
      let 引擎 = 浏览器.引擎
      await 进入当前版本(引擎, 根, '1.1.0')
      await 登录并进入首页(引擎, 根, 第二密码)
      let 恢复页地址 = new URL('recovery.html', 根).href
      await 引擎.导航(恢复页地址, { waitUntil: 'domcontentloaded' })
      await 引擎.验证可见(引擎.按角色('heading', { name: '外部备份', exact: true }), { timeout: 30_000 })
      let 正文 = await 等待外壳页文字(引擎, '1.0.0', 30_000)
      提交附件([
        {
          类型: '图片',
          内容类型: 'image/png',
          内容: (await 浏览器.截图()).toString('base64'),
          说明: '断网时新启动器托管的恢复页, 列出了旧版留下的版本和槽',
        },
      ])
      提交附件([{ 类型: '文本', 内容: `恢复页正文 (节选)\n${正文.slice(0, 600)}` }], { 并入上一组: true })
      // 在恢复页里回退到旧版的 1.0.0 槽 (新恢复页 + 旧数据)
      let 旧槽 = 必需(当前状态.槽id们.get(`${提交}/1.0.0`), '旧槽')
      await 引擎.点击(
        引擎.定位('tr', { hasText: 旧槽.slice(0, 8) }).getByRole('button', { name: '回退到此槽', exact: true }),
        { timeout: 20_000 },
      )
      await 引擎.等待地址('**/v/1.0.0/login.html**', { timeout: 60_000, waitUntil: 'load' })
      await 登录并进入首页(引擎, 根, 第一密码)
      let 新槽 = 必需(当前状态.槽id们.get(`${提交}/1.1.0`), '新槽')
      await 引擎.导航(恢复页地址, { waitUntil: 'domcontentloaded' })
      await 引擎.点击(
        引擎.定位('tr', { hasText: 新槽.slice(0, 8) }).getByRole('button', { name: '回退到此槽', exact: true }),
        { timeout: 20_000 },
      )
      await 引擎.等待地址('**/v/1.1.0/login.html**', { timeout: 60_000, waitUntil: 'load' })
      await 登录并进入首页(引擎, 根, 第二密码)
      当前状态.新启动器等待期间的数据 = { 回退后版本: '1.0.0', 切回后版本: 解析地址中的版本(引擎.获得地址()) }
      await 当前状态.服务.重新启动()
      return 当前状态
    }),
    离线观察<状态>(`${标签}: 确认断网回退和切回成功, 数据对应各自的槽`, async (当前状态, 提交附件): Promise<void> => {
      核对(提交附件, '回退到 1.0.0 再切回 1.1.0', 当前状态.新启动器等待期间的数据, {
        回退后版本: '1.0.0',
        切回后版本: '1.1.0',
      })
    }),
    离线行为<状态>(`${标签}: 用新代码继续升级到 1.2.0 并回退`, async (当前状态, 提交附件): Promise<状态> => {
      let 浏览器 = 取浏览器(当前状态)
      let 根 = 当前状态.服务.根地址()
      let 页 = 浏览器.引擎
      await 进入当前版本(页, 根, '1.1.0')
      await 登录并进入首页(页, 根, 第二密码)
      await 发起升级(页, 根, '1.2.0', false)
      await 页.断言
        .poll(async (): Promise<string | undefined> => 解析地址中的版本(页.获得地址()), {
          timeout: 120_000,
          message: '没有升级到 1.2.0',
          intervals: [300],
        })
        .toBe('1.2.0')
      await 页.断言
        .poll(
          async (): Promise<string | undefined> =>
            (await 读取框架库(页).catch((): undefined => undefined))?.指针?.version,
          { timeout: 60_000, intervals: [300] },
        )
        .toBe('1.2.0')
      // 新版本里的数据来自旧版的当前槽 (第二个密码)
      await 登录并进入首页(页, 根, 第二密码)
      当前状态.事实们.set(`${提交}/升级后`, await 读取兼容事实(页))
      // 回退到旧版留下的 1.0.0 槽 (新启动器 + 旧版本代码)
      let 旧槽 = 必需(当前状态.槽id们.get(`${提交}/1.0.0`), '旧槽')
      await 回退并等待(浏览器, 根, 旧槽, '1.0.0')
      await 登录并进入首页(页, 根, 第一密码)
      当前状态.事实们.set(`${提交}/回退后`, await 读取兼容事实(页))
      提交附件([
        {
          类型: '图片',
          内容类型: 'image/png',
          内容: (await 浏览器.截图()).toString('base64'),
          说明: '新启动器上从旧版 1.1.0 升级到新版本 1.2.0, 再回退到旧版 1.0.0 的槽',
        },
      ])
      return 当前状态
    }),
    离线观察<状态>(
      `${标签}: 确认新代码的升级和回退正常, 旧外壳缓存已清理`,
      async (当前状态, 提交附件): Promise<void> => {
        let 升级后 = 必需(当前状态.事实们.get(`${提交}/升级后`), '升级后事实')
        let 回退后 = 必需(当前状态.事实们.get(`${提交}/回退后`), '回退后事实')
        核对(
          提交附件,
          '升级到 1.2.0 后: 新增版本和槽, 旧的都保留',
          { 指针版本: 升级后.指针版本, 版本们: 升级后.版本们, 槽们: 升级后.槽们, 外壳缓存数: 升级后.外壳缓存们.length },
          {
            指针版本: '1.2.0',
            版本们: ['1.0.0', '1.1.0', '1.2.0'],
            槽们: ['1.0.0/首次安装', '1.1.0/升级迁移结果', '1.2.0/升级迁移结果'],
            外壳缓存数: 1,
          },
        )
        核对(
          提交附件,
          '回退到旧版槽后: 版本 1.0.0, 槽和版本登记仍在',
          { 指针版本: 回退后.指针版本, 槽数: 回退后.槽们.length, 版本们: 回退后.版本们 },
          { 指针版本: '1.0.0', 槽数: 3, 版本们: ['1.0.0', '1.1.0', '1.2.0'] },
        )
      },
    ),
  ]
}

let 业务流程 = new 流程<状态>({
  初始化: async (工具): Promise<状态> => {
    let 新站点 = await 组装站点({ 版本: '1.2.0' })
    let 旧站点们 = new Map<string, 旧版站点们>()
    for (let 提交 of 旧启动器提交们) 旧站点们.set(提交, await 构建旧版站点们(提交, ['1.0.0', '1.1.0']))
    let 首个旧站点 = 旧站点们.values().next().value
    let 服务 = await 静态站点服务.启动(必需(首个旧站点, '旧站点').站点['1.0.0'] ?? 新站点)
    return { 工具, 服务, 新站点, 旧站点们, 事实们: new Map(), 槽id们: new Map() }
  },
  名称: '启动器更新后旧数据仍可用 (旧启动器 -> 当前启动器)',
  标签们: ['浏览器', '启动器', '兼容'],
  测试思路:
    '对每个登记的旧启动器提交: 用该提交自己的构建脚本构建旧版启动器, 外壳和业务版本, 用它安装 1.0.0, 写入数据, 升级到 1.1.0 并改数据 (留下两个槽)。随后服务器换成当前代码的新启动器和新版本 1.2.0 并保持旧页面打开: 核对新启动器安装后进入等待, 旧启动器照常服务并能完成回退与切回, 数据不受影响。关闭所有页面后新启动器激活: 核对指针, 槽, 登记, 版本缓存都还在, 旧外壳缓存被清理, 旧数据可登录; 断网使用并在新恢复页回退再切回; 最后用新代码升级到 1.2.0 并回退到旧槽。',
  步骤们: [
    ...旧启动器提交们.flatMap(兼容步骤们),
    离线观察<状态>(
      '确认全部旧启动器提交都已验证',
      async (当前状态, 提交附件): Promise<void> => {
        核对(
          提交附件,
          '验证过的旧启动器提交',
          [...当前状态.旧站点们.values()].map((项): string => 项.提交),
          [...旧启动器提交们],
        )
        await 取浏览器(当前状态).关闭()
      },
      { 收尾: true },
    ),
  ],
  覆盖验收点们: [验收点们['启动器更新后数据可用']].map((点: 验收点 | undefined): 验收点 => {
    if (点 instanceof 验收点 === false || 业务需求.包含(点) === false)
      throw new Error('流程“启动器更新后旧数据仍可用 (旧启动器 -> 当前启动器)”引用了无效的验收点')
    return 点
  }),
})

export default class 导出的需求测试 extends 需求测试 {
  public constructor() {
    super([业务需求], [业务流程], { 使用测试服务: false })
  }
}
