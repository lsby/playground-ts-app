import { 项目标识 } from '../../../app/meta-info'
import { 清单总大小 } from '../../../model/offline-version/offline-version'
import { 创建元素 } from '../../global/tools/create-element'
import { 格式化文件大小 } from '../../global/tools/format-file-size'
import { 离线存储 } from '../offline-store'
import { 创建分区, 创建段落, 创建表格, 创建页面容器 } from './shell-ui'

// 外壳恢复页 (阶段一只读): 展示当前指针, 已登记版本, 数据库槽, 最近运行日志与存储占用

function 格式化时间(毫秒: number): string {
  return new Date(毫秒).toLocaleString()
}

async function 渲染(): Promise<void> {
  let 存储 = new 离线存储(项目标识)
  let 容器 = 创建页面容器('恢复页')
  let 作用域 = new URL('.', location.href).href

  let [指针, 登记列表, 槽列表, 日志列表, 协议版本] = await Promise.all([
    存储.读当前指针(),
    存储.读全部版本登记(),
    存储.读全部数据库槽(),
    存储.读最近运行日志(50),
    存储.读启动器协议版本(),
  ])

  容器.append(
    创建元素链接(作用域),
    创建分区('当前指针', [
      创建段落(
        指针 === undefined
          ? '尚未安装任何版本'
          : `版本 ${指针.version}, 数据库槽 ${指针.slotId}, 切换于 ${格式化时间(指针.switchedAt)}`,
      ),
      创建段落(`启动器协议版本: ${协议版本 ?? '未记录'}`, true),
    ]),
    创建分区('已登记版本', [
      创建表格(
        ['版本', '安装时间', '大小', '数据库迁移', '提交'],
        登记列表.map((登记) => [
          登记.version,
          格式化时间(登记.installedAt),
          格式化文件大小(清单总大小(登记.manifest)),
          登记.manifest.latestMigration,
          登记.manifest.gitCommit,
        ]),
      ),
    ]),
    创建分区('数据库槽', [
      创建表格(
        ['标识', '文件名', '绑定版本', '用途', '创建时间'],
        槽列表.map((槽) => [槽.id, 槽.fileName, 槽.version, 槽.reason, 格式化时间(槽.createdAt)]),
      ),
    ]),
    创建分区('存储占用', [创建段落(await 读取存储占用文字())]),
    创建分区('最近运行日志', [
      创建表格(
        ['时间', '级别', '来源', '内容'],
        日志列表.map((日志) => [格式化时间(日志.at), 日志.level, 日志.source, 日志.message]),
      ),
    ]),
  )
}

async function 读取存储占用文字(): Promise<string> {
  let 估算 = await navigator.storage.estimate()
  let 持久 = await navigator.storage.persisted()
  if (估算.usage === undefined || 估算.quota === undefined) return '浏览器无法估算存储占用'
  return `已用 ${格式化文件大小(估算.usage)} / 配额 ${格式化文件大小(估算.quota)}, 持久存储: ${持久 ? '已授予' : '未授予'}`
}

function 创建元素链接(作用域: string): HTMLAnchorElement {
  return 创建元素('a', {
    href: 作用域,
    textContent: '回到当前版本',
    style: { display: 'inline-block', marginBottom: 'var(--间距-4)', color: 'var(--主色调)' },
  })
}

渲染().catch((错误: unknown) => {
  document.body.appendChild(创建段落(`恢复页加载失败: ${错误 instanceof Error ? 错误.message : String(错误)}`))
})
