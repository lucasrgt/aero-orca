import { aeroKanbanLanguageName } from './aero-kanban-translation'

/* oxlint-disable unicorn/no-thenable -- SAFETY: `then` is the Given/When/Then schema field, not promise behavior. */
const TRIAGE_SCHEMA = {
  type: 'object',
  properties: {
    checks: {
      type: 'array',
      items: { type: 'boolean' },
      description: 'exactly 8 booleans, in rubric order'
    },
    spec: {
      type: 'object',
      properties: {
        story: { type: 'string', description: 'the outcome as one user story' },
        acceptance: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              given: { type: 'string' },
              when: { type: 'string' },
              then: { type: 'string' }
            },
            required: ['given', 'when', 'then'],
            additionalProperties: false
          },
          description: '1 to 6 verifiable Given/When/Then criteria'
        }
      },
      required: ['story', 'acceptance'],
      additionalProperties: false
    },
    assumptions: {
      type: 'array',
      items: { type: 'string' },
      description:
        'at most 6 short sentences, in English: the technical decisions you made yourself'
    },
    questions: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          q: {
            type: 'string',
            description: 'a plain-words question in English of at most 140 characters'
          },
          options: {
            type: 'array',
            items: { type: 'string' },
            description: '2 to 4 short English options, at most 40 characters each'
          },
          recommended: {
            type: 'integer',
            description: '0-based index of the recommended option'
          }
        },
        required: ['q', 'options', 'recommended'],
        additionalProperties: false
      },
      description: 'at most 2 product or priority decisions only the user can make; usually empty'
    },
    split: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          desc: { type: 'string', description: 'what to build, including its own acceptance' }
        },
        required: ['title', 'desc'],
        additionalProperties: false
      },
      description: 'empty, or 2 to 4 smaller cards when this one is too big for one run'
    },
    risk: { type: 'string', enum: ['low', 'medium', 'high'] },
    estimate_min: { type: 'integer', description: 'estimated minutes of agent work' }
  },
  required: ['checks', 'spec', 'assumptions', 'questions', 'split', 'risk', 'estimate_min'],
  additionalProperties: false
}
/* oxlint-enable unicorn/no-thenable */

/**
 * autopilot.rs `TRIAGE_SCHEMA`: what a readiness judge must answer with. The mirrored translation is
 * asked for only when the interface (`language`) is not English.
 */
export function aeroKanbanTriageSchema(language?: string): Record<string, unknown> {
  if (language === undefined) {
    return TRIAGE_SCHEMA
  }
  const name = aeroKanbanLanguageName(language)
  const { questions } = TRIAGE_SCHEMA.properties
  const strings = { type: 'array', items: { type: 'string' } }
  return {
    ...TRIAGE_SCHEMA,
    properties: {
      ...TRIAGE_SCHEMA.properties,
      assumptions_tr: {
        ...strings,
        description: `the same assumptions translated into ${name}, same length and order`
      },
      questions: {
        ...questions,
        items: {
          ...questions.items,
          properties: {
            ...questions.items.properties,
            tr: {
              type: 'object',
              properties: {
                q: { type: 'string', description: `the question translated into ${name}` },
                options: {
                  ...strings,
                  description: `the options translated into ${name}, same number and order`
                }
              },
              required: ['q', 'options'],
              additionalProperties: false
            }
          },
          required: [...questions.items.required, 'tr']
        }
      }
    },
    required: [...TRIAGE_SCHEMA.required, 'assumptions_tr']
  }
}
