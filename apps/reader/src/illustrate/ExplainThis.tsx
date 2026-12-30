import { useEffect, useState } from 'react'

import { ExplainCard, type ExplainCardProps } from './ExplainCard'
import { startExplanation, type ExplainTarget } from './explainRuntime'

export function ExplainThis({
  target,
  dismiss,
}: {
  target: ExplainTarget
  dismiss: () => void
}) {
  const [props, update] = useState<ExplainCardProps>()
  useEffect(() => startExplanation(target, update, dismiss), [target, dismiss])
  return props ? <ExplainCard {...props} /> : null
}
