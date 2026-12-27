import type { Commands } from '../../shared/ipc'
import { abortLookup, lookupWord } from '../services/lookupService'
import * as recommendations from '../services/recommendationService'

type DictionaryCommands = Pick<Commands,
  'lookupWord' | 'lookupRecommendation' | 'abortLookup' | 'getRecommendations' | 'abortRecommendations' |
  'recommendationFeedback' | 'undoRecommendationFeedback' | 'setRecommendationPreference' |
  'importCorpus' | 'setCorpusMode' | 'advanceCorpusReview' | 'pauseCorpusReview' | 'discardCorpusReview' |
  'reviewCorpusWords' | 'removeCorpusWords' | 'removeCorpusWord'>

export function dictionary(): DictionaryCommands {
  return {
    lookupWord(id, word) {
      recommendations.abortRecommendations()
      return lookupWord(id, word)
    },
    lookupRecommendation(requestId, id) {
      recommendations.abortRecommendations()
      const item = recommendations.recommendedLookupTarget(id)
      const sense = item.source === 'corpus' ? undefined : { pos: item.pos, meaning: item.meaning }
      return lookupWord(requestId, item.word, sense)
    },
    abortLookup,
    getRecommendations: request => recommendations.getRecommendations(request),
    abortRecommendations: () => recommendations.abortRecommendations(),
    recommendationFeedback: (id, kind) => recommendations.recommendationFeedback(id, kind),
    undoRecommendationFeedback: word => recommendations.undoRecommendationFeedback(word),
    setRecommendationPreference: patch => recommendations.setRecommendationPreference(patch),
    importCorpus: (words, mode) => recommendations.importCorpus(words, mode),
    setCorpusMode: mode => recommendations.setCorpusMode(mode),
    // 远端必须携带开始时读到的版本，缺省值不得回退到服务内部的初始版本。
    advanceCorpusReview: (id, offset, revision) => recommendations.advanceCorpusReview(id, offset, revision ?? ''),
    pauseCorpusReview: id => recommendations.pauseCorpusReview(id),
    discardCorpusReview: id => recommendations.discardCorpusReview(id),
    reviewCorpusWords: words => recommendations.reviewCorpusWords(words),
    removeCorpusWords: words => recommendations.removeCorpusWords(words),
    removeCorpusWord: word => recommendations.removeCorpusWord(word)
  }
}
