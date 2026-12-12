import { 流程, 需求测试, 验收点 } from '../../../src/model/test-requirement'
import { 导航到站点根, 提交登录, 重设管理员密码 } from '../../requirement-support/offline-version/offline-test-app'
import { 构建未开启离线的站点 } from '../../requirement-support/offline-version/offline-test-build'
import {
  核对,
  离线行为,
  离线观察,
  type 离线流程状态,
} from '../../requirement-support/offline-version/offline-test-flow'
import { 准备测试页面, 读取框架库, 读取页面状态 } from '../../requirement-support/offline-version/offline-test-page'
import { 静态站点服务 } from '../../requirement-support/offline-version/offline-test-server'
import { 业务需求, 验收点们 } from './index.requirement'

type 状态 = 离线流程状态

function 取引擎(当前状态: 状态): ReturnType<状态['工具']['浏览器']['获得']> {
  return 当前状态.工具.浏览器.获得('用户')
}

let 业务流程 = new 流程<状态>({
  初始化: async (工具): Promise<状态> => {
    let 站点 = await 构建未开启离线的站点()
    let 服务 = await 静态站点服务.启动(站点)
    return { 工具, 服务 }
  },
  名称: '未开启离线版本时纯前端应用行为不变',
  标签们: ['浏览器', '兼容'],
  测试思路:
    '用不开启离线版本的方式构建纯前端应用并直接部署, 访问后设置管理员密码并登录, 核对页面没有被启动器控制, 没有注册 Service Worker, 没有创建离线框架库和缓存, 地址里没有版本目录, 服务器也没有收到启动器和版本列表的请求。',
  步骤们: [
    离线行为<状态>('访问站点, 设置管理员密码并登录', async (当前状态): Promise<状态> => {
      let 引擎 = await 当前状态.工具.浏览器.打开('用户')
      await 准备测试页面(引擎)
      await 导航到站点根(引擎, 当前状态.服务.根地址())
      await 引擎.等待地址('**/login.html*', { timeout: 30000, waitUntil: 'domcontentloaded' })
      await 引擎.验证可见(引擎.按角色('button', { name: '登录', exact: true }), { timeout: 20000 })
      await 重设管理员密码(引擎, 'PlainPass26!')
      await 提交登录(引擎, 'admin', 'PlainPass26!')
      await 引擎.验证可见(引擎.按角色('heading', { name: '项目首页', exact: true }), { timeout: 20000 })
      return 当前状态
    }),
    离线观察<状态>(
      '确认没有启动器, 没有离线框架库, 地址里没有版本目录',
      async (当前状态, 提交附件): Promise<void> => {
        let 引擎 = 取引擎(当前状态)
        let 页面 = await 读取页面状态(引擎)
        核对(
          提交附件,
          '页面状态',
          {
            被启动器控制: 页面.被启动器控制,
            注册数: 页面.注册数,
            地址里有版本目录: /\/v\/\d+\.\d+\.\d+\//u.test(页面.地址),
            有登录令牌: 页面.有登录令牌,
          },
          { 被启动器控制: false, 注册数: 0, 地址里有版本目录: false, 有登录令牌: true },
        )
        let 库 = await 读取框架库(引擎)
        核对(
          提交附件,
          '没有离线框架库和缓存',
          { 框架库存在: 库.存在, 缓存名们: 库.缓存名们 },
          { 框架库存在: false, 缓存名们: [] },
        )
        核对(
          提交附件,
          '服务器没有收到启动器, 版本列表和版本目录的请求',
          当前状态.服务.请求路径们.filter((路径): boolean =>
            /sw\.js|versions\.(json|sig)|\/v\/|recovery\.html|upgrade\.html/u.test(路径),
          ),
          [],
        )
      },
      { 收尾: true },
    ),
  ],
  覆盖验收点们: [验收点们['未开启离线不受影响']].map((点: 验收点 | undefined): 验收点 => {
    if (点 instanceof 验收点 === false || 业务需求.包含(点) === false)
      throw new Error('流程“未开启离线版本时纯前端应用行为不变”引用了无效的验收点')
    return 点
  }),
})

export default class 导出的需求测试 extends 需求测试 {
  public constructor() {
    super([业务需求], [业务流程], { 使用测试服务: false })
  }
}
