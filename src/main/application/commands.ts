import { COMMANDS, IPC, type CommandName, type Commands } from '../../shared/ipc'
import { createReviewService } from '../services/reviewService'
import { studyPage, studySnapshot } from '../services/studyService'
import { preferences } from './preferences'
import { dictionary } from './dictionary'
import { reading } from './reading'
import type { HostPorts } from './ports'

/** 只在组装应用时创建一次，平台只负责传递已授权的请求和结果。 */
export function createCommands(host: HostPorts): Commands {
  const review = createReviewService(undefined, undefined, () => host.emit(IPC.ReviewChanged))
  return {
    ...preferences(host),
    ...reading(host),
    ...dictionary(),
    studySnapshot: () => studySnapshot(),
    studyPage: query => studyPage(query),
    reviewOverview: search => review.overview(search),
    startReview: config => review.start(config),
    getReview: id => review.get(id),
    revealReview: command => review.reveal(command),
    rateReview: (command, rating) => review.rate(command, rating),
    skipReview: command => review.skip(command),
    undoReview: (id, revision) => review.undo(id, revision),
    endReview: (id, revision) => review.end(id, revision)
  }
}

export type Handler = (...args: unknown[]) => unknown

export function commandHandlers(host: HostPorts): Map<string, Handler> {
  const handlers = createCommands(host)
  const routes = new Map<string, Handler>()
  for (const key of Object.keys(COMMANDS) as CommandName[]) {
    const channel = COMMANDS[key]
    if (routes.has(channel)) throw Error('重复的应用命令 ' + channel)
    routes.set(channel, handlers[key] as Handler)
  }
  return routes
}
