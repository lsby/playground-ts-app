import { chromium, expect, type BrowserContext, type CDPSession, type Locator, type Page } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { 独占无头浏览器 } from '../../../src/test-tools/browser-resource-lock'
import { 登记清理 } from './offline-test-flow'
import type { 离线测试引擎 } from './offline-test-page'

// 用持久化的浏览器配置目录启动 Playwright 的 Chromium, 用于真实崩溃和重启:
// - 框架引擎每个会话都是全新上下文, 关闭后数据就没了; 这里数据放在用户数据目录里, 同一个目录可以反复启动.
// - 崩溃: 对浏览器进程 (和它的全部子进程) 发 SIGKILL, 不走任何正常关闭流程.
// - 同时只允许一个无头浏览器 (与框架共用同一把锁), 用完, 出错都会关闭并删除临时目录

let 默认超时毫秒 = 10_000
let 浏览器断言 = expect.configure({ timeout: 默认超时毫秒 })

export function 创建临时目录(前缀: string): string {
  let 目录 = fs.mkdtempSync(path.join(os.tmpdir(), `offline-test-${前缀}-`))
  登记清理(`删除临时目录 ${目录}`, (): Promise<void> => {
    fs.rmSync(目录, { recursive: true, force: true })
    return Promise.resolve()
  })
  return 目录
}

export async function 复制目录(源: string, 目标: string): Promise<void> {
  await fs.promises.rm(目标, { recursive: true, force: true })
  await fs.promises.cp(源, 目标, { recursive: true })
}

type 进程信息 = { pid: number; ppid: number; 内存KB: number; 命令: string }

/** 列出浏览器主进程 (命令行里带有这个用户数据目录) 和它的全部子孙进程 (渲染, GPU, 工具进程等) */
function 列出浏览器进程(用户数据目录: string): 进程信息[] {
  let 输出 = execFileSync('ps', ['-axo', 'pid=,ppid=,rss=,command='], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  let 标记 = `--user-data-dir=${用户数据目录}`
  let 全部: 进程信息[] = []
  for (let 行 of 输出.split('\n')) {
    let 匹配 = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/u.exec(行)
    if (匹配 === null || 匹配[4] === undefined) continue
    全部.push({ pid: Number(匹配[1]), ppid: Number(匹配[2]), 内存KB: Number(匹配[3]), 命令: 匹配[4] })
  }
  let 结果 = 全部.filter((进程): boolean => 进程.命令.includes(标记))
  let 已收集 = new Set(结果.map((进程): number => 进程.pid))
  // 子孙进程: 反复把 "父进程已在集合里" 的进程加入
  for (let 变化 = true; 变化; ) {
    变化 = false
    for (let 进程 of 全部) {
      if (已收集.has(进程.pid) === false && 已收集.has(进程.ppid) === true) {
        已收集.add(进程.pid)
        结果.push(进程)
        变化 = true
      }
    }
  }
  return 结果
}

function 杀进程们(进程们: 进程信息[]): void {
  for (let 进程 of 进程们) {
    try {
      process.kill(进程.pid, 'SIGKILL')
    } catch {
      // 已经退出
    }
  }
}

export type 内存采样结果 = { 峰值MB: number; 采样次数: number }

/** 适配器: 让 Playwright 页面满足页面辅助函数需要的引擎能力 */
class 页面引擎适配 implements 离线测试引擎 {
  public constructor(
    private readonly 页面实例: () => Page,
    private readonly 上下文实例: () => BrowserContext,
  ) {}

  public get 断言(): typeof expect {
    return 浏览器断言
  }

  public 导航(地址: string, 参数?: Parameters<Page['goto']>[1]): ReturnType<Page['goto']> {
    return this.页面实例().goto(地址, 参数)
  }

  public 获得地址(): string {
    return this.页面实例().url()
  }

  public 按角色(角色: Parameters<Page['getByRole']>[0], 参数?: Parameters<Page['getByRole']>[1]): Locator {
    return this.页面实例().getByRole(角色, 参数)
  }

  public 定位(选择器: string, 参数?: Parameters<Page['locator']>[1]): Locator {
    return this.页面实例().locator(选择器, 参数)
  }

  public async 验证可见(
    目标: Locator,
    参数?: Parameters<ReturnType<typeof expect<Locator>>['toBeVisible']>[0],
  ): Promise<void> {
    await 浏览器断言(目标).toBeVisible(参数)
  }

  public async 点击(目标: Locator, 参数?: Parameters<Locator['click']>[0]): Promise<string | undefined> {
    await 目标.click(参数)
    return undefined
  }

  public async 输入(目标: Locator, 文本: string, 参数?: Parameters<Locator['fill']>[1]): Promise<void> {
    await 目标.fill(文本, 参数)
  }

  public async 等待地址(
    地址: Parameters<Page['waitForURL']>[0],
    参数?: Parameters<Page['waitForURL']>[1],
  ): Promise<void> {
    await this.页面实例().waitForURL(地址, 参数)
  }

  public async 添加初始化脚本(脚本: () => void): Promise<void> {
    // 放在上下文上: 之后新开的页面和弹窗也带着它
    await this.上下文实例().addInitScript(脚本)
  }
}

export function 创建页面引擎(页面: Page): 离线测试引擎 {
  return new 页面引擎适配(
    (): Page => 页面,
    (): BrowserContext => 页面.context(),
  )
}

export class 持久浏览器 {
  private 上下文: BrowserContext | undefined
  private 当前页面: Page | undefined
  private 释放锁: (() => void) | undefined
  private 取消登记: (() => void) | undefined
  private 已崩溃或关闭 = true
  private readonly 初始化脚本们: string[] = []

  public 引擎: 离线测试引擎 = new 页面引擎适配(
    (): Page => this.页面(),
    (): BrowserContext => {
      if (this.上下文 === undefined) throw new Error('浏览器没有启动')
      return this.上下文
    },
  )
  /** 用户数据目录由调用方创建和删除 (见 创建临时目录). 同一个目录可以反复 启动 */
  public constructor(
    public readonly 用户数据目录: string,
    private readonly 说明: string,
    // 阻止 Service Worker: 只读现场时用, 启动器不会被唤醒, 也就不会触发恢复, 看到的就是崩溃后原样留下的存储
    private readonly 选项: { 阻止SW?: boolean } = {},
  ) {}

  /** 把另一个标签页设为当前页 (引擎和 页面() 之后都指向它), 例如原来的页面被关闭之后 */
  public 设为当前页(页面: Page): void {
    this.当前页面 = 页面
  }

  public 页面(): Page {
    if (this.当前页面 === undefined) throw new Error('浏览器没有启动')
    return this.当前页面
  }

  public 正在运行(): boolean {
    return this.已崩溃或关闭 === false
  }

  /** 以字符串形式注册的初始化脚本 (启动前登记, 每次启动都会注入; 启动后登记则只对之后的页面生效) */
  public async 添加初始化脚本源码(源码: string): Promise<void> {
    this.初始化脚本们.push(源码)
    if (this.上下文 !== undefined) await this.上下文.addInitScript(new Function(源码) as () => void)
  }

  public async 启动(): Promise<void> {
    if (this.已崩溃或关闭 === false) throw new Error('浏览器已经在运行')
    this.释放锁 = await 独占无头浏览器(this.说明)
    // 出错或流程失败时由全局清理兜底: 杀进程, 释放锁
    this.取消登记 = 登记清理(`关闭浏览器 ${this.说明}`, (): Promise<void> => this.强制清理())
    try {
      this.上下文 = await chromium.launchPersistentContext(this.用户数据目录, {
        headless: true,
        ...(this.选项.阻止SW === true ? { serviceWorkers: 'block' } : {}),
      })
      this.已崩溃或关闭 = false
      this.上下文.setDefaultTimeout(默认超时毫秒)
      this.上下文.setDefaultNavigationTimeout(默认超时毫秒)
      for (let 源码 of this.初始化脚本们) await this.上下文.addInitScript(new Function(源码) as () => void)
      this.当前页面 = this.上下文.pages()[0] ?? (await this.上下文.newPage())
    } catch (错误) {
      await this.强制清理()
      throw 错误
    }
  }

  /** 真实崩溃: SIGKILL 浏览器主进程和全部子进程, 不走关闭流程. 数据留在用户数据目录里 */
  public async 崩溃(): Promise<{ 被杀进程数: number }> {
    let 进程们 = 列出浏览器进程(this.用户数据目录)
    if (进程们.length === 0) throw new Error('找不到要杀掉的浏览器进程')
    // 先杀不带 --type 的主进程, 再杀其余 (子进程在主进程死后通常会自行退出, 这里不留任何残余)
    杀进程们(
      [...进程们].sort((甲, 乙): number => Number(甲.命令.includes(' --type=')) - Number(乙.命令.includes(' --type='))),
    )
    await this.收尾(进程们.length)
    return { 被杀进程数: 进程们.length }
  }

  /** 正常关闭 (用于做种子数据后保存干净的数据目录, 以及流程结束) */
  public async 关闭(): Promise<void> {
    let 上下文 = this.上下文
    this.上下文 = undefined
    this.当前页面 = undefined
    try {
      if (上下文 !== undefined) await 上下文.close()
    } finally {
      await this.收尾(0)
    }
  }

  private async 强制清理(): Promise<void> {
    杀进程们(列出浏览器进程(this.用户数据目录))
    await this.收尾(0)
  }

  private async 收尾(_被杀数: number): Promise<void> {
    let 上下文 = this.上下文
    this.上下文 = undefined
    this.当前页面 = undefined
    if (上下文 !== undefined) {
      // 浏览器被杀后上下文可能一直等不到关闭回应: 限时, 超时就放弃 (进程已经死了)
      await Promise.race([
        上下文.close().catch((): void => undefined),
        new Promise<void>((完成): void => void setTimeout(完成, 5000)),
      ])
    }
    // 等进程真正退出, 避免下一次用同一目录启动时撞上 SingletonLock
    let 截止 = Date.now() + 15_000
    while (列出浏览器进程(this.用户数据目录).length > 0 && Date.now() < 截止) {
      杀进程们(列出浏览器进程(this.用户数据目录))
      await new Promise<void>((完成): void => void setTimeout(完成, 100))
    }
    this.已崩溃或关闭 = true
    this.释放锁?.()
    this.释放锁 = undefined
    this.取消登记?.()
    this.取消登记 = undefined
  }

  public async 截图(): Promise<Buffer> {
    return await this.页面().screenshot({ scale: 'css', timeout: 默认超时毫秒 })
  }

  public async 新开CDP会话(页面?: Page): Promise<CDPSession> {
    if (this.上下文 === undefined) throw new Error('浏览器没有启动')
    return await this.上下文.newCDPSession(页面 ?? this.页面())
  }

  /** 再开一个标签页 (同一个浏览器上下文), 返回页面和它的引擎 */
  public async 新开页面(): Promise<{ 页面: Page; 引擎: 离线测试引擎 }> {
    if (this.上下文 === undefined) throw new Error('浏览器没有启动')
    let 页面 = await this.上下文.newPage()
    return { 页面, 引擎: 创建页面引擎(页面) }
  }

  /** 每隔一小段时间累加全部浏览器进程的常驻内存, 记录峰值 */
  public 开始内存采样(间隔毫秒: number = 200): { 停止: () => 内存采样结果 } {
    let 峰值KB = 0
    let 次数 = 0
    let 定时器 = setInterval((): void => {
      let 合计 = 列出浏览器进程(this.用户数据目录).reduce((和, 进程): number => 和 + 进程.内存KB, 0)
      次数 += 1
      if (合计 > 峰值KB) 峰值KB = 合计
    }, 间隔毫秒)
    return {
      停止: (): 内存采样结果 => {
        clearInterval(定时器)
        return { 峰值MB: Math.round(峰值KB / 1024), 采样次数: 次数 }
      },
    }
  }
}
