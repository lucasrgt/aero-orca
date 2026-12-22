import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { useTranslate } from '@/i18n/use-translate'
import type {
  AeroKnowledgeFilter,
  AeroKnowledgeList
} from '../../../../../shared/aero/aero-knowledge-panel'
import { aeroNoteTypeLabel } from './aero-knowledge-labels'

// A Select item cannot have an empty value.
const ANY = '__any__'

type Option = { value: string; label: string }

function FilterSelect({
  label,
  any,
  value,
  options,
  onChange
}: {
  label: string
  any: string
  value: string
  options: Option[]
  onChange: (value: string) => void
}): React.JSX.Element {
  // A filter whose last note is gone stays listed, so the select never shows blank.
  const listed =
    value && !options.some((option) => option.value === value)
      ? [...options, { value, label: value }]
      : options
  return (
    <Select value={value || ANY} onValueChange={(next) => onChange(next === ANY ? '' : next)}>
      <SelectTrigger size="xs" className="w-full min-w-0" aria-label={label}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={ANY}>{any}</SelectItem>
        {listed.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

export function AeroKnowledgeFilters({
  filter,
  list,
  onChange
}: {
  filter: AeroKnowledgeFilter
  list: AeroKnowledgeList | null
  onChange: (change: Partial<AeroKnowledgeFilter>) => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <div className="grid grid-cols-2 gap-2">
      <FilterSelect
        label={t('aero.knowledge.filterType', 'Type')}
        any={t('aero.knowledge.anyType', 'Any type')}
        value={filter.type}
        options={(list?.types ?? []).map(({ value, count }) => ({
          value,
          label: `${aeroNoteTypeLabel(t, value)} (${count})`
        }))}
        onChange={(type) => onChange({ type })}
      />
      <FilterSelect
        label={t('aero.knowledge.filterTag', 'Tag')}
        any={t('aero.knowledge.anyTag', 'Any tag')}
        value={filter.tag}
        options={(list?.tags ?? []).map(({ value, count }) => ({
          value,
          label: `${value} (${count})`
        }))}
        onChange={(tag) => onChange({ tag })}
      />
      <FilterSelect
        label={t('aero.knowledge.filterCell', 'Area')}
        any={t('aero.knowledge.anyCell', 'Any area')}
        value={filter.cell}
        options={(list?.cells ?? []).map(({ value, count }) => ({
          value,
          label: `${value} (${count})`
        }))}
        onChange={(cell) => onChange({ cell })}
      />
      <FilterSelect
        label={t('aero.knowledge.filterState', 'Health')}
        any={t('aero.knowledge.anyState', 'Any health')}
        value={filter.state === 'all' ? '' : filter.state}
        options={[
          { value: 'stale', label: t('aero.knowledge.stale', 'Check again') },
          { value: 'retired', label: t('aero.knowledge.retired', 'Replaced') }
        ]}
        onChange={(state) =>
          onChange({ state: state === 'stale' || state === 'retired' ? state : 'all' })
        }
      />
      <div className="col-span-2">
        <Select
          value={filter.sort}
          onValueChange={(sort) => onChange({ sort: sort === 'recent' ? 'recent' : 'relevance' })}
        >
          <SelectTrigger
            size="xs"
            className="w-full"
            aria-label={t('aero.knowledge.sort', 'Order')}
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="relevance">
              {t('aero.knowledge.sortRelevance', 'Most relevant first')}
            </SelectItem>
            <SelectItem value="recent">{t('aero.knowledge.sortRecent', 'Newest first')}</SelectItem>
          </SelectContent>
        </Select>
      </div>
    </div>
  )
}
