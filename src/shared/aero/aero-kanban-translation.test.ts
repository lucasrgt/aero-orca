import { expect, it } from 'vitest'
import { aeroKanbanLanguage, aeroQuestionFor } from './aero-kanban-translation'

it('shows a translation only when it lines up, and always answers with the English option', () => {
  const asked = {
    question: 'Which format?',
    answer: '',
    options: ['CSV file', 'JSON file'],
    tr: { lang: 'pt-BR', question: 'Qual formato?', options: ['Arquivo CSV', 'Arquivo JSON'] }
  }
  const translated = [
    { value: 'CSV file', label: 'Arquivo CSV' },
    { value: 'JSON file', label: 'Arquivo JSON' }
  ]
  const english = [
    { value: 'CSV file', label: 'CSV file' },
    { value: 'JSON file', label: 'JSON file' }
  ]
  expect(aeroQuestionFor(asked, 'pt')).toEqual({
    question: 'Qual formato?',
    answer: '',
    options: translated
  })
  expect(aeroQuestionFor({ ...asked, answer: 'JSON file' }, 'pt').answer).toBe('Arquivo JSON')
  expect(aeroQuestionFor({ ...asked, answer: 'Both' }, 'pt').answer).toBe('Both')
  expect(aeroQuestionFor(asked, 'en').options).toEqual(english)
  expect(aeroQuestionFor(asked, 'es').options).toEqual(english)
  // a translation that lost an option would send the wrong answer
  const short = { ...asked, tr: { ...asked.tr, options: ['Arquivo JSON'] } }
  expect(aeroQuestionFor(short, 'pt')).toEqual({
    question: 'Which format?',
    answer: '',
    options: english
  })
  expect([aeroKanbanLanguage('pt'), aeroKanbanLanguage('en')]).toEqual(['pt-BR', undefined])
})
