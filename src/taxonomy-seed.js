// Seed taxonomy: one Core profile that every market profile extends.
// Edit these in the app (Taxonomy screen); this file is only used to create
// the first published version of each profile in BigQuery.

export const VERBS = ['view', 'click', 'start', 'submit', 'complete', 'select', 'change', 'share', 'error'];

export const PROFILES = [
  {
    profile_id: 'core',
    name: 'Core',
    extends: null,
    objects: [
      { name: 'page', actions: ['view'], required_params: ['page_type', 'content_group'] },
      { name: 'cta', actions: ['click'], required_params: ['cta_text', 'cta_location'] },
      { name: 'form', actions: ['start', 'submit', 'error'], required_params: ['form_name'] },
      { name: 'search', actions: ['submit'], required_params: ['search_term', 'results_count'] }
    ],
    params: [
      { name: 'page_type', type: 'string', values: null, format: 'snake_case' },
      { name: 'content_group', type: 'string', values: null, format: 'snake_case' },
      { name: 'cta_text', type: 'string', values: null, format: 'as shown, max 100 chars' },
      { name: 'cta_location', type: 'enum', values: ['hero', 'sidebar', 'sticky', 'footer', 'inline'] },
      { name: 'form_name', type: 'string', values: null, format: 'snake_case' },
      { name: 'field_name', type: 'string', values: null, format: 'snake_case' },
      { name: 'error_type', type: 'enum', values: ['required', 'format', 'server'] },
      { name: 'search_term', type: 'string', values: null, format: 'lower case' },
      { name: 'results_count', type: 'integer', values: null }
    ]
  },
  {
    profile_id: 'werken_bij',
    name: 'Werken-bij (employer)',
    extends: 'core',
    objects: [
      { name: 'vacancy', actions: ['view', 'select', 'share'], required_params: ['vacancy_id', 'vacancy_title', 'location', 'contract_type'] },
      { name: 'vacancy_list', actions: ['view', 'change'], required_params: ['filter_type', 'filter_value', 'results_count'] },
      { name: 'application', actions: ['start', 'submit', 'complete', 'error'], required_params: ['vacancy_id', 'apply_method'] },
      { name: 'talent_pool', actions: ['start', 'submit'], required_params: ['discipline'] }
    ],
    params: [
      { name: 'vacancy_id', type: 'string', values: null, format: 'ATS id, never the slug' },
      { name: 'vacancy_title', type: 'string', values: null },
      { name: 'location', type: 'string', values: null, format: 'city, lower case' },
      { name: 'contract_type', type: 'enum', values: ['vast', 'flex', 'stage', 'freelance'] },
      { name: 'apply_method', type: 'enum', values: ['form', 'ats_redirect', 'whatsapp'] },
      { name: 'filter_type', type: 'string', values: null, format: 'snake_case' },
      { name: 'filter_value', type: 'string', values: null, format: 'lower case' },
      { name: 'discipline', type: 'string', values: null, format: 'lower case' },
      { name: 'step_name', type: 'string', values: null, format: 'snake_case' }
    ]
  },
  {
    profile_id: 'recruitment_agency',
    name: 'Recruitment agency',
    extends: 'core',
    objects: [
      { name: 'vacancy', actions: ['view', 'select', 'share'], required_params: ['vacancy_id', 'sector', 'location', 'contract_type'] },
      { name: 'vacancy_list', actions: ['view', 'change'], required_params: ['filter_type', 'filter_value'] },
      { name: 'application', actions: ['start', 'submit', 'complete', 'error'], required_params: ['vacancy_id', 'apply_method'] },
      { name: 'candidate_profile', actions: ['start', 'submit'], required_params: ['sector'] },
      { name: 'client_lead', actions: ['start', 'submit'], required_params: ['lead_type', 'sector'] }
    ],
    params: [
      { name: 'vacancy_id', type: 'string', values: null, format: 'ATS id' },
      { name: 'sector', type: 'enum', values: ['logistics', 'tech', 'finance', 'healthcare', 'other'] },
      { name: 'location', type: 'string', values: null, format: 'city, lower case' },
      { name: 'contract_type', type: 'enum', values: ['vast', 'flex', 'uitzend', 'detachering'] },
      { name: 'apply_method', type: 'enum', values: ['form', 'ats_redirect', 'whatsapp'] },
      { name: 'filter_type', type: 'string', values: null },
      { name: 'filter_value', type: 'string', values: null },
      { name: 'lead_type', type: 'enum', values: ['staffing_request', 'callback', 'quote'] },
      { name: 'company_size', type: 'enum', values: ['1-10', '11-50', '51-200', '201-1000', '1000+'] }
    ]
  },
  {
    profile_id: 'b2b_lead_gen',
    name: 'B2B lead generation',
    extends: 'core',
    objects: [
      { name: 'lead', actions: ['start', 'submit', 'complete'], required_params: ['lead_type', 'form_name'] },
      { name: 'demo', actions: ['start', 'submit', 'complete'], required_params: ['product'] },
      { name: 'content_download', actions: ['start', 'submit'], required_params: ['content_type', 'content_title'] },
      { name: 'contact', actions: ['click'], required_params: ['contact_method'] },
      { name: 'pricing', actions: ['view', 'change'], required_params: ['plan_name'] },
      { name: 'newsletter', actions: ['submit'], required_params: ['list_name'] }
    ],
    params: [
      { name: 'lead_type', type: 'enum', values: ['contact', 'quote', 'callback', 'demo', 'trial'] },
      { name: 'company_size', type: 'enum', values: ['1-10', '11-50', '51-200', '201-1000', '1000+'] },
      { name: 'industry', type: 'string', values: null, format: 'lower case' },
      { name: 'product', type: 'string', values: null },
      { name: 'meeting_tool', type: 'string', values: null },
      { name: 'content_type', type: 'enum', values: ['whitepaper', 'ebook', 'case', 'webinar', 'report'] },
      { name: 'content_title', type: 'string', values: null },
      { name: 'gated', type: 'boolean', values: null },
      { name: 'contact_method', type: 'enum', values: ['phone', 'email', 'whatsapp', 'chat'] },
      { name: 'plan_name', type: 'string', values: null },
      { name: 'billing_period', type: 'enum', values: ['monthly', 'yearly'] },
      { name: 'list_name', type: 'string', values: null }
    ]
  }
];
