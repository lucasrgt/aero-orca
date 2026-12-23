import { aeroRadarHeat } from './aero-radar-heat'
import type { AeroRadarSettings } from './aero-radar-settings'
import type { AeroRadarBoard, AeroRadarFinding, AeroRadarPilot } from './aero-radar-tree'

const WORDS = {
  en: {
    scan: 'Scan',
    news: 'News scan (Brazil, the US and Europe, the last week)',
    adjacent: 'Adjacent scan (neighbours of the hottest themes)',
    dig: 'Dug deeper',
    'auto-dig': "Autonomous dig (the radar's own choice)",
    board: 'Board review',
    nothing: 'No new findings.',
    next: 'Next step',
    sources: 'Sources',
    question: 'Next question',
    folder: 'Folder',
    run: 'How to run it, after you read the code',
    needsYou: 'What it needs from you',
    estimate: (f: AeroRadarFinding) =>
      `R$${f.monthly_brl_low}-${f.monthly_brl_high} a month, first income in ${f.months_to_first_income} months, ${f.hours_per_week} h/week, R$${f.capital_brl} up front`,
    unestimated: 'no estimates',
    grades: (f: AeroRadarFinding) =>
      `complexity ${f.complexity}/5, evidence ${f.evidence_strength}/5`,
    confidence: 'Confidence',
    low: 'low',
    medium: 'medium',
    high: 'high',
    potential: 'Potential',
    effort: 'Effort',
    heat: 'heat',
    kill: 'Kill',
    park: 'Park',
    deepen: 'Dig deeper',
    pilot: 'Pilot',
    autonomy: 'fit for agents',
    saturation: 'saturation',
    user_effort: 'your effort',
    credential_barrier: 'credential barrier',
    legal_risk: 'legal risk',
    demand: 'demand',
    investor: 'Investor',
    operator: 'Operator',
    market_skeptic: 'Market skeptic',
    ai_lead: 'AI lead',
    ethics_legal: 'Ethics and legal'
  },
  'pt-BR': {
    scan: 'Varredura',
    news: 'Varredura de notícias (Brasil, EUA e Europa, última semana)',
    adjacent: 'Varredura vizinha (perto dos temas mais quentes)',
    dig: 'Aprofundamento',
    'auto-dig': 'Aprofundamento autônomo (escolha do Radar)',
    board: 'Reunião do conselho',
    nothing: 'Nenhum achado novo.',
    next: 'Próximo passo',
    sources: 'Fontes',
    question: 'Próxima pergunta',
    folder: 'Pasta',
    run: 'Como rodar, depois de ler o código',
    needsYou: 'O que ele precisa de você',
    estimate: (f: AeroRadarFinding) =>
      `R$${f.monthly_brl_low}-${f.monthly_brl_high} por mês, primeira renda em ${f.months_to_first_income} meses, ${f.hours_per_week} h/semana, R$${f.capital_brl} de início`,
    unestimated: 'sem estimativas',
    grades: (f: AeroRadarFinding) =>
      `complexidade ${f.complexity}/5, evidência ${f.evidence_strength}/5`,
    confidence: 'Confiança',
    low: 'baixa',
    medium: 'média',
    high: 'alta',
    potential: 'Potencial',
    effort: 'Esforço',
    heat: 'calor',
    kill: 'Matar',
    park: 'Guardar',
    deepen: 'Aprofundar',
    pilot: 'Piloto',
    autonomy: 'aderência a agentes',
    saturation: 'saturação',
    user_effort: 'seu esforço',
    credential_barrier: 'barreira de credencial',
    legal_risk: 'risco legal',
    demand: 'demanda',
    investor: 'Investidor',
    operator: 'Operador',
    market_skeptic: 'Cético do mercado',
    ai_lead: 'Líder de IA',
    ethics_legal: 'Ética e jurídico'
  }
}
const SCORES = [
  'autonomy',
  'saturation',
  'user_effort',
  'credential_barrier',
  'legal_risk',
  'demand'
] as const
type Origin = 'scan' | 'news' | 'adjacent' | 'dig' | 'auto-dig' | 'board' | 'pilot'

/** One round's part of the day's report, as plain text: the page never renders it as markup. */
export function aeroRadarReportSection(input: {
  at: Date
  origin: Origin
  target: AeroRadarFinding | undefined
  found: readonly AeroRadarFinding[]
  board: AeroRadarBoard | null
  pilot?: AeroRadarPilot
  settings: AeroRadarSettings
}): string {
  const { at, origin, target, found, board, pilot, settings } = input
  const words = WORDS[settings.language]
  const clock = [at.getHours(), at.getMinutes()]
    .map((part) => String(part).padStart(2, '0'))
    .join(':')
  const lines = [`## ${clock} · ${words[origin]}${target ? `: ${target.title}` : ''}`, '']
  if (board) {
    const scores = SCORES.map((name) => `${words[name]} ${board.scores[name]}/5`)
    const verdict = words[board.verdict === 'dig' ? 'deepen' : board.verdict]
    lines.push(`${verdict} · ${scores.join(' · ')}`, '', board.rationale, '')
    if (board.next_question) {
      lines.push(`${words.question}: ${board.next_question}`, '')
    }
    lines.push(...board.advisors.map(({ role, take }) => `- ${words[role]}: ${take}`), '')
  } else if (pilot) {
    lines.push(pilot.summary, '', `${words.folder}: radar-pilots/${pilot.folder}`, '')
    if (pilot.how_to_run) {
      lines.push(`${words.run}:`, pilot.how_to_run, '')
    }
    if (pilot.needs.length > 0) {
      lines.push(`${words.needsYou}:`, ...pilot.needs.map((need) => `- ${need}`), '')
    }
  } else if (found.length === 0) {
    lines.push(words.nothing, '')
  }
  for (const finding of found) {
    lines.push(
      `### ${finding.title}`,
      `${finding.lens} · ${finding.evidence_strength > 0 ? `${words.estimate(finding)}, ${words.grades(finding)}` : words.unestimated} · ${words.heat} ${aeroRadarHeat(finding, settings).heat.toFixed(0)}`,
      `${words.confidence}: ${words[finding.confidence]}`,
      '',
      finding.summary,
      ''
    )
    for (const name of ['potential', 'effort'] as const) {
      if (finding[name]) {
        lines.push(`${words[name]}: ${finding[name]}`, '')
      }
    }
    if (finding.next_step) {
      lines.push(`${words.next}: ${finding.next_step}`, '')
    }
    if (finding.sources.length > 0) {
      lines.push(`${words.sources}:`, ...finding.sources.map(({ url }) => `- ${url}`), '')
    }
  }
  return `${lines.join('\n')}\n`
}
