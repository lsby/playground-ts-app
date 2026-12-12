import { 流程, 需求测试, 验收点 } from '../../../src/model/test-requirement'
import { 导航到站点根, 等待外壳页文字 } from '../../requirement-support/offline-version/offline-test-app'
import {
  构造攻击者重签站点,
  构造文件被篡改站点,
  组装站点,
} from '../../requirement-support/offline-version/offline-test-build'
import {
  核对,
  离线行为,
  离线观察,
  type 离线流程状态,
} from '../../requirement-support/offline-version/offline-test-flow'
import {
  准备测试页面,
  发起升级,
  尝试读取框架库,
  解析地址中的版本,
  读取框架库,
} from '../../requirement-support/offline-version/offline-test-page'
import { 静态站点服务 } from '../../requirement-support/offline-version/offline-test-server'
import { 业务需求, 验收点们 } from './index.requirement'

type 站点们 = {
  好的一点零: string
  攻击者重签的一点零: string
  文件被篡改的一点零: string
  文件被篡改的一点一: string
  攻击者重签的一点一: string
}
type 状态 = 离线流程状态 & { 站点们: 站点们 }

function 取引擎(当前状态: 状态): ReturnType<状态['工具']['浏览器']['获得']> {
  return 当前状态.工具.浏览器.获得('用户')
}

/** 从未成功安装过: 框架库要么不存在, 要么没有任何指针, 版本登记和版本缓存 */
async function 读取空安装现状(引擎: ReturnType<状态['工具']['浏览器']['获得']>): Promise<unknown> {
  let 库 = await 读取框架库(引擎)
  return {
    指针: 库.指针,
    版本们: 库.版本们,
    槽数: 库.槽们.length,
    版本缓存: 库.缓存名们.filter((名): boolean => /-app-\d+\.\d+\.\d+$/u.test(名)),
  }
}

let 业务流程 = new 流程<状态>({
  初始化: async (工具): Promise<状态> => {
    let 好的一点零 = await 组装站点({ 版本: '1.0.0' })
    let 好的一点一 = await 组装站点({ 版本: '1.1.0' })
    let 站点们: 站点们 = {
      好的一点零,
      攻击者重签的一点零: 构造攻击者重签站点(好的一点零, '1.0.0', 'attacker-1.0.0'),
      文件被篡改的一点零: 构造文件被篡改站点(好的一点零, '1.0.0', 'tampered-1.0.0'),
      文件被篡改的一点一: 构造文件被篡改站点(好的一点一, '1.1.0', 'tampered-1.1.0'),
      攻击者重签的一点一: 构造攻击者重签站点(好的一点一, '1.1.0', 'attacker-1.1.0'),
    }
    // 先放被攻击者重签的 1.0.0, 首次访问就会遇到它
    let 服务 = await 静态站点服务.启动(站点们.攻击者重签的一点零)
    return { 工具, 服务, 站点们 }
  },
  名称: '被篡改的版本和降级请求都被拒绝',
  标签们: ['浏览器', '签名', '安全'],
  测试思路:
    '用另一把密钥重签清单, 或只改文件内容不改清单, 分别作为首次安装和升级的来源, 核对安装和升级都失败且不登记版本, 不留下版本缓存; 站点修好后可以正常安装; 已安装后再发起降级, 核对被拒绝。',
  步骤们: [
    离线行为<状态>('首次访问清单被另一把密钥签名的站点', async (当前状态): Promise<状态> => {
      let 引擎 = await 当前状态.工具.浏览器.打开('用户')
      await 准备测试页面(引擎)
      await 导航到站点根(引擎, 当前状态.服务.根地址())
      await 等待外壳页文字(引擎, '安装失败', 40000)
      return 当前状态
    }),
    离线观察<状态>('确认签名不符导致安装失败且没有登记任何版本', async (当前状态, 提交附件): Promise<void> => {
      let 引擎 = 取引擎(当前状态)
      let 正文 = await 等待外壳页文字(引擎, '安装失败')
      提交附件([{ 类型: '文本', 内容: `引导页提示: ${正文}` }])
      核对(提交附件, '签名不符时的提示包含 "签名"', 正文.includes('签名'), true)
      核对(提交附件, '没有登记版本, 没有版本缓存', await 读取空安装现状(引擎), {
        指针: null,
        版本们: [],
        槽数: 0,
        版本缓存: [],
      })
    }),
    离线行为<状态>('站点换成文件内容被改的 1.0.0 后重试', async (当前状态): Promise<状态> => {
      let 引擎 = 取引擎(当前状态)
      当前状态.服务.切换站点(当前状态.站点们.文件被篡改的一点零)
      await 引擎.点击(引擎.按角色('button', { name: '重试', exact: true }), { timeout: 10000 })
      await 等待外壳页文字(引擎, '文件大小不符', 40000)
      return 当前状态
    }),
    离线观察<状态>('确认文件哈希不符同样安装失败且不留痕迹', async (当前状态, 提交附件): Promise<void> => {
      let 引擎 = 取引擎(当前状态)
      核对(提交附件, '没有登记版本, 没有版本缓存', await 读取空安装现状(引擎), {
        指针: null,
        版本们: [],
        槽数: 0,
        版本缓存: [],
      })
    }),
    离线行为<状态>('站点修好后重试', async (当前状态): Promise<状态> => {
      let 引擎 = 取引擎(当前状态)
      当前状态.服务.切换站点(当前状态.站点们.好的一点零)
      await 引擎.点击(引擎.按角色('button', { name: '重试', exact: true }), { timeout: 10000 })
      await 引擎.断言
        .poll(
          async (): Promise<boolean> => {
            if (解析地址中的版本(引擎.获得地址()) !== undefined) return true
            let 继续 = 引擎.按角色('button', { name: '继续', exact: true })
            if ((await 继续.count()) === 1) await 继续.click({ timeout: 3000 }).catch((): void => undefined)
            return false
          },
          { timeout: 40000, message: '修好站点后没有安装成功', intervals: [300] },
        )
        .toBe(true)
      return 当前状态
    }),
    离线观察<状态>('确认修好后正常安装 1.0.0', async (当前状态, 提交附件): Promise<void> => {
      let 引擎 = 取引擎(当前状态)
      let 库 = await 读取框架库(引擎)
      核对(
        提交附件,
        '安装结果',
        { 指针版本: 库.指针?.version, 版本们: 库.版本们 },
        { 指针版本: '1.0.0', 版本们: ['1.0.0'] },
      )
    }),
    离线行为<状态>('发布文件内容被改的 1.1.0 并发起升级', async (当前状态): Promise<状态> => {
      let 引擎 = 取引擎(当前状态)
      当前状态.服务.切换站点(当前状态.站点们.文件被篡改的一点一)
      await 发起升级(引擎, 当前状态.服务.根地址(), '1.1.0', false)
      await 等待外壳页文字(引擎, '升级没有完成', 60000)
      return 当前状态
    }),
    离线观察<状态>('确认被改的 1.1.0 升级失败且没有登记', async (当前状态, 提交附件): Promise<void> => {
      let 引擎 = 取引擎(当前状态)
      let 正文 = await 等待外壳页文字(引擎, '文件大小不符')
      提交附件([{ 类型: '文本', 内容: `升级页提示: ${正文}` }])
      await 引擎.断言
        .poll(async () => (await 尝试读取框架库(引擎))?.升级日志 ?? null, {
          timeout: 30000,
          message: '升级日志没有被清理',
        })
        .toBeNull()
      let 库 = await 读取框架库(引擎)
      核对(
        提交附件,
        '当前版本不变, 没有登记 1.1.0 也没有它的缓存',
        {
          指针版本: 库.指针?.version,
          版本们: 库.版本们,
          缓存: 库.缓存名们.filter((名): boolean => 名.endsWith('-app-1.1.0')),
        },
        { 指针版本: '1.0.0', 版本们: ['1.0.0'], 缓存: [] },
      )
    }),
    离线行为<状态>('发布被另一把密钥重签的 1.1.0 并发起升级', async (当前状态): Promise<状态> => {
      let 引擎 = 取引擎(当前状态)
      当前状态.服务.切换站点(当前状态.站点们.攻击者重签的一点一)
      await 引擎.点击(引擎.按角色('button', { name: '返回应用', exact: true }), { timeout: 10000 })
      await 引擎.等待地址('**/v/1.0.0/login.html**', { timeout: 30000, waitUntil: 'load' })
      await 发起升级(引擎, 当前状态.服务.根地址(), '1.1.0', false)
      await 等待外壳页文字(引擎, '升级没有完成', 60000)
      return 当前状态
    }),
    离线观察<状态>('确认签名不符的 1.1.0 升级失败且没有登记', async (当前状态, 提交附件): Promise<void> => {
      let 引擎 = 取引擎(当前状态)
      let 正文 = await 等待外壳页文字(引擎, '签名')
      提交附件([{ 类型: '文本', 内容: `升级页提示: ${正文}` }])
      await 引擎.断言
        .poll(async () => (await 尝试读取框架库(引擎))?.升级日志 ?? null, {
          timeout: 30000,
          message: '升级日志没有被清理',
        })
        .toBeNull()
      let 库 = await 读取框架库(引擎)
      核对(
        提交附件,
        '当前版本不变, 没有登记 1.1.0',
        { 指针版本: 库.指针?.version, 版本们: 库.版本们 },
        { 指针版本: '1.0.0', 版本们: ['1.0.0'] },
      )
    }),
    离线行为<状态>('发起降级到 0.9.0', async (当前状态): Promise<状态> => {
      let 引擎 = 取引擎(当前状态)
      await 引擎.点击(引擎.按角色('button', { name: '返回应用', exact: true }), { timeout: 10000 })
      await 引擎.等待地址('**/v/1.0.0/login.html**', { timeout: 30000, waitUntil: 'load' })
      await 发起升级(引擎, 当前状态.服务.根地址(), '0.9.0', false)
      await 等待外壳页文字(引擎, '无法升级', 30000)
      return 当前状态
    }),
    离线观察<状态>(
      '确认降级被拒绝',
      async (当前状态, 提交附件): Promise<void> => {
        let 引擎 = 取引擎(当前状态)
        let 正文 = await 等待外壳页文字(引擎, '不高于当前版本')
        提交附件([{ 类型: '文本', 内容: `升级页提示: ${正文}` }])
        let 库 = await 读取框架库(引擎)
        核对(
          提交附件,
          '没有任何变化',
          { 指针版本: 库.指针?.version, 版本们: 库.版本们 },
          { 指针版本: '1.0.0', 版本们: ['1.0.0'] },
        )
      },
      { 收尾: true },
    ),
  ],
  覆盖验收点们: [验收点们['篡改的版本被拒绝']].map((点: 验收点 | undefined): 验收点 => {
    if (点 instanceof 验收点 === false || 业务需求.包含(点) === false)
      throw new Error('流程“被篡改的版本和降级请求都被拒绝”引用了无效的验收点')
    return 点
  }),
})

export default class 导出的需求测试 extends 需求测试 {
  public constructor() {
    super([业务需求], [业务流程], { 使用测试服务: false })
  }
}
