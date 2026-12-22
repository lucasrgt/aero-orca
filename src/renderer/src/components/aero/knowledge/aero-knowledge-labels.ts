import type { Translate } from '@/i18n/use-translate'

/** A value Aero does not know is shown as written: the file may come from a newer version. */
export function aeroNoteTypeLabel(t: Translate, type: string): string {
  switch (type) {
    case 'fact':
      return t('aero.knowledge.type.fact', 'Fact')
    case 'decision':
      return t('aero.knowledge.type.decision', 'Decision')
    case 'rule':
      return t('aero.knowledge.type.rule', 'Rule')
    case 'doc':
      return t('aero.knowledge.type.doc', 'Document')
    case 'prompt':
      return t('aero.knowledge.type.prompt', 'Prompt')
    case 'contract':
      return t('aero.knowledge.type.contract', 'Contract')
    default:
      return type
  }
}

export function aeroProvenanceLabel(t: Translate, provenance: string): string {
  switch (provenance) {
    case 'dito':
      return t('aero.knowledge.provenance.stated', 'Stated')
    case 'observado':
      return t('aero.knowledge.provenance.observed', 'Observed')
    case 'inferido':
      return t('aero.knowledge.provenance.inferred', 'Inferred')
    case 'importado':
      return t('aero.knowledge.provenance.imported', 'Imported')
    default:
      return provenance
  }
}

export function aeroDecayLabel(t: Translate, decay: string): string {
  switch (decay) {
    case 'volatile':
      return t('aero.knowledge.decay.volatile', 'Volatile · check after 30 days')
    case 'seasonal':
      return t('aero.knowledge.decay.seasonal', 'Seasonal · check after 180 days')
    case 'stable':
      return t('aero.knowledge.decay.stable', 'Stable · check after 2 years')
    default:
      return decay
  }
}

export function aeroLinkLabel(t: Translate, kind: string, direction: 'out' | 'in'): string {
  const out = direction === 'out'
  switch (kind) {
    case 'depends_on':
      return out
        ? t('aero.knowledge.link.dependsOn', 'Depends on')
        : t('aero.knowledge.link.neededBy', 'Needed by')
    case 'references':
      return out
        ? t('aero.knowledge.link.references', 'References')
        : t('aero.knowledge.link.referencedBy', 'Referenced by')
    case 'replaces':
      return out
        ? t('aero.knowledge.link.replaces', 'Replaces')
        : t('aero.knowledge.link.replacedBy', 'Replaced by')
    case 'duplicates':
      return t('aero.knowledge.link.duplicates', 'Duplicate of')
    default:
      return kind
  }
}
