import { 流程, 需求测试, 验收点 } from '../../../src/model/test-requirement'
import {
  等待外壳页文字,
  进入当前版本,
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
import {
  发起升级,
  发起回退,
  解析地址中的版本,
  读取框架库,
} from '../../requirement-support/offline-version/offline-test-page'
import { 静态站点服务 } from '../../requirement-support/offline-version/offline-test-server'
import { 业务需求, 验收点们 } from './index.requirement'

type 状态 = 离线流程状态 & { 站点们: { 一点零: string; 一点一: string }; 旧槽id?: string; 书签请求数?: number }

let 旧密码 = 'OldPass26!'
// 书签指向已删除版本里的一个业务页面, 重定向后应落在当前版本的同一页面
let 书签路径 = 'v/1.1.0/login.html'

function 取引擎(当前状态: 状态): ReturnType<状态['工具']['浏览器']['获得']> {
  return 当前状态.工具.浏览器.获得('用户')
}

function 必需<T>(值: T | undefined, 名称: string): T {
  if (值 === undefined) throw new Error(`流程状态缺少 ${名称}`)
  return 值
}

/** 打开书签地址. 启动器的重定向可能让 Playwright 报 "被另一次导航打断", 这是预期内的, 由调用方按地址条件等待 */
async function 打开书签(当前状态: 状态): Promise<void> {
  let 引擎 = 取引擎(当前状态)
  try {
    await 引擎.导航(new URL(书签路径, 当前状态.服务.根地址()).href, { waitUntil: 'domcontentloaded' })
  } catch (错误) {
    if (错误 instanceof Error && /is interrupted by another navigation|net::ERR_ABORTED/u.test(错误.message)) return
    throw 错误
  }
}

async function 等待落到当前版本(当前状态: 状态): Promise<void> {
  let 引擎 = 取引擎(当前状态)
  await 引擎.等待地址('**/v/1.0.0/login.html**', { timeout: 30000, waitUntil: 'load' })
}

let 业务流程 = new 流程<状态>({
  初始化: async (工具): Promise<状态> => {
    let 一点零 = await 组装站点({ 版本: '1.0.0' })
    let 一点一 = await 组装站点({ 版本: '1.1.0' })
    let 服务 = await 静态站点服务.启动(一点零)
    return { 工具, 服务, 站点们: { 一点零, 一点一 } }
  },
  名称: '删除版本后旧书签回到当前离线版本',
  标签们: ['浏览器', '离线', '启动器'],
  测试思路:
    '安装 1.0.0, 升级到 1.1.0, 回退到 1.0.0, 在恢复页删除 1.1.0。断网后打开指向 1.1.0 的书签, 核对落到当前版本 1.0.0 的同一页面; 恢复网络 (服务器仍提供 1.1.0) 再打开同一个书签, 核对仍落到当前版本, 地址保持稳定没有刷新循环, 书签请求没有走到网络。',
  步骤们: [
    离线行为<状态>('安装 1.0.0 并设置管理员密码', async (当前状态): Promise<状态> => {
      let 引擎 = await 当前状态.工具.浏览器.打开('用户')
      await 首次安装并进入应用(引擎, 当前状态.服务.根地址())
      await 进入当前版本(引擎, 当前状态.服务.根地址())
      await 重设管理员密码(引擎, 旧密码)
      let 库 = await 读取框架库(引擎)
      return { ...当前状态, 旧槽id: 必需(库.指针?.slotId, '当前槽') }
    }),
    离线行为<状态>('发布并升级到 1.1.0, 再回退到 1.0.0 的槽', async (当前状态): Promise<状态> => {
      let 引擎 = 取引擎(当前状态)
      当前状态.服务.切换站点(当前状态.站点们.一点一)
      await 进入当前版本(引擎, 当前状态.服务.根地址(), '1.0.0')
      await 发起升级(引擎, 当前状态.服务.根地址(), '1.1.0', false)
      await 引擎.等待地址('**/v/1.1.0/login.html**', { timeout: 90000, waitUntil: 'load' })
      await 发起回退(引擎, 当前状态.服务.根地址(), 必需(当前状态.旧槽id, '旧槽id'))
      await 引擎.等待地址('**/v/1.0.0/login.html**', { timeout: 60000, waitUntil: 'load' })
      return 当前状态
    }),
    离线行为<状态>('在恢复页删除版本 1.1.0', async (当前状态): Promise<状态> => {
      let 引擎 = 取引擎(当前状态)
      await 引擎.导航(new URL('recovery.html', 当前状态.服务.根地址()).href, { waitUntil: 'domcontentloaded' })
      await 引擎.点击(引擎.按角色('button', { name: '删除版本和槽', exact: true }), { timeout: 20000 })
      await 等待外壳页文字(引擎, '删除版本 1.1.0完成', 30000)
      return 当前状态
    }),
    离线观察<状态>('确认 1.1.0 已删除, 当前版本仍是 1.0.0', async (当前状态, 提交附件): Promise<void> => {
      let 库 = await 读取框架库(取引擎(当前状态))
      核对(
        提交附件,
        '版本登记与指针',
        { 指针版本: 库.指针?.version, 版本们: 库.版本们 },
        { 指针版本: '1.0.0', 版本们: ['1.0.0'] },
      )
    }),
    离线行为<状态>('断网后打开指向已删除版本 1.1.0 的书签', async (当前状态): Promise<状态> => {
      await 当前状态.服务.停止()
      await 打开书签(当前状态)
      await 等待落到当前版本(当前状态)
      return 当前状态
    }),
    离线观察<状态>('确认断网时落到当前版本的同一页面', async (当前状态, 提交附件): Promise<void> => {
      let 引擎 = 取引擎(当前状态)
      let 地址 = new URL(引擎.获得地址())
      核对(
        提交附件,
        '最终地址',
        { 版本: 解析地址中的版本(地址.href), 页面: 地址.pathname.endsWith('/v/1.0.0/login.html') },
        { 版本: '1.0.0', 页面: true },
      )
      await 引擎.验证可见(引擎.按角色('button', { name: '登录', exact: true }), { timeout: 20000 })
    }),
    离线行为<状态>('恢复网络 (服务器仍提供 1.1.0), 再次打开同一个书签', async (当前状态): Promise<状态> => {
      await 当前状态.服务.重新启动()
      let 之前 = 当前状态.服务.请求路径们.length
      await 打开书签(当前状态)
      await 等待落到当前版本(当前状态)
      // 留出时间让运行锁核对版本等逻辑有机会触发刷新, 有循环的话地址和请求会持续变化
      await new Promise<void>((完成): void => void setTimeout(完成, 5000))
      return {
        ...当前状态,
        书签请求数: 当前状态.服务.请求路径们.slice(之前).filter((路径): boolean => 路径.includes('/v/1.1.0/')).length,
      }
    }),
    离线观察<状态>(
      '确认联网时同样落到当前版本, 地址稳定, 没有走到服务器上的 1.1.0',
      async (当前状态, 提交附件): Promise<void> => {
        let 引擎 = 取引擎(当前状态)
        let 地址 = new URL(引擎.获得地址())
        核对(
          提交附件,
          '等待之后的最终地址',
          { 版本: 解析地址中的版本(地址.href), 页面: 地址.pathname.endsWith('/v/1.0.0/login.html') },
          { 版本: '1.0.0', 页面: true },
        )
        核对(提交附件, '没有请求服务器上的 1.1.0 页面或文件', 当前状态.书签请求数, 0)
        await 引擎.验证可见(引擎.按角色('button', { name: '登录', exact: true }), { timeout: 20000 })
      },
      { 收尾: true },
    ),
  ],
  覆盖验收点们: [验收点们['删除版本后旧书签']].map((点: 验收点 | undefined): 验收点 => {
    if (点 instanceof 验收点 === false || 业务需求.包含(点) === false)
      throw new Error('流程“删除版本后旧书签回到当前离线版本”引用了无效的验收点')
    return 点
  }),
})

export default class 导出的需求测试 extends 需求测试 {
  public constructor() {
    super([业务需求], [业务流程], { 使用测试服务: false })
  }
}
