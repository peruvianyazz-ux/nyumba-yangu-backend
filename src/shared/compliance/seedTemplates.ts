import type {
  ComplianceApplicabilityCriteria,
  ComplianceChecklistTemplateItem,
  ComplianceDueCadence,
  ComplianceEvidenceRequirementDef,
  CompliancePackCode,
  ComplianceRequiredFieldDef,
  ComplianceRuleHistoryEntry,
  ComplianceValidationRuleSpec,
} from './types.ts';

export interface RegulatoryRuleSeedTemplate {
  pack_code: CompliancePackCode;
  identifier: string;
  title: string;
  authority: string;
  jurisdiction: string;
  industry: string;
  effective_from: string;
  expiry_date: string | null;
  version: number;
  verification_status: 'NEEDS_VERIFICATION';
  due_cadence: ComplianceDueCadence;
  due_day_of_month: number | null;
  lead_alert_days: number;
  fee_minor: number;
  required_data: ComplianceRequiredFieldDef[];
  validation_rule: ComplianceValidationRuleSpec;
  evidence_required: ComplianceEvidenceRequirementDef[];
  applicability_criteria: ComplianceApplicabilityCriteria;
  checklist_template: ComplianceChecklistTemplateItem[];
  notes: string;
}

export const DEFAULT_REGULATORY_RULE_TEMPLATES: readonly RegulatoryRuleSeedTemplate[] = [
  {
    pack_code: 'KRA',
    identifier: 'KE-KRA-TAX-ETIMS-V1',
    title: 'KRA PIN, Tax Obligation & eTIMS Pack (NEEDS_VERIFICATION)',
    authority: 'Kenya Revenue Authority (KRA)',
    jurisdiction: 'Kenya (National)',
    industry: 'All Business Verticals',
    effective_from: '2025-01-01',
    expiry_date: null,
    version: 1,
    verification_status: 'NEEDS_VERIFICATION',
    due_cadence: 'NEEDS_VERIFICATION',
    due_day_of_month: null,
    lead_alert_days: 30,
    fee_minor: 0,
    required_data: [
      {
        key: 'registration_number',
        label: 'KRA PIN (User-Entered, NEEDS_VERIFICATION)',
        field_type: 'text',
        required: true,
        help_text: 'Enter your official KRA PIN; verify active tax obligations on iTax.',
      },
      {
        key: 'tax_obligation_scope',
        label: 'Registered Tax Obligations (e.g. VAT / TOT / PAYE / Income Tax)',
        field_type: 'text',
        required: true,
      },
      {
        key: 'etims_device_serial',
        label: 'eTIMS CU / OSCU / VSCU Device Identifier (if applicable)',
        field_type: 'text',
        required: false,
      },
    ],
    validation_rule: {
      mode: 'ALL_OF',
      rules: [
        {
          kind: 'REQUIRED_FIELDS',
          fields: ['registration_number', 'tax_obligation_scope'],
          message: 'Record KRA PIN and active iTax obligation scope.',
        },
        {
          kind: 'EXPIRY_NOT_PASSED',
          field: 'expiry_date',
          message: 'Tax Compliance Certificate (TCC) expiry date has passed.',
        },
        {
          kind: 'MIN_EVIDENCE',
          count: 1,
          message: 'Upload KRA PIN certificate or latest Tax Compliance Certificate.',
        },
      ],
    },
    evidence_required: [
      {
        code: 'KRA_PIN_CERT',
        label: 'KRA PIN Certificate / iTax Obligation Extract (NEEDS_VERIFICATION)',
        required: true,
      },
      {
        code: 'KRA_TCC',
        label: 'Tax Compliance Certificate (TCC) PDF',
        required: false,
      },
    ],
    applicability_criteria: {
      industries: ['*'],
      counties: ['*'],
      legal_entity_types: ['*'],
      licence_statuses: ['*'],
    },
    checklist_template: [
      {
        item_key: 'kra_pin_and_obligations',
        title: '[NEEDS_VERIFICATION] Confirm KRA PIN & active iTax obligations',
        description: 'Verify VAT, TOT, PAYE, Withholding, and Corporate/Individual Income Tax obligations directly in iTax.',
        required_evidence_code: 'KRA_PIN_CERT',
      },
      {
        item_key: 'kra_etims_onboarding',
        title: '[NEEDS_VERIFICATION] Verify eTIMS invoicing setup & CU serial',
        description: 'Confirm eTIMS onboarding and invoice transmission with KRA.',
      },
      {
        item_key: 'kra_tcc_renewal',
        title: '[NEEDS_VERIFICATION] Upload current Tax Compliance Certificate & set expiry alert',
        description: 'Attach official TCC PDF and verify its expiry date.',
        required_evidence_code: 'KRA_TCC',
      },
    ],
    notes: 'NEEDS_VERIFICATION: Confirm tax filing dates, thresholds, and rates directly with KRA.',
  },
  {
    pack_code: 'ODPC',
    identifier: 'KE-ODPC-DPA-V1',
    title: 'Data Protection Controller / Processor Pack (NEEDS_VERIFICATION)',
    authority: 'Office of the Data Protection Commissioner (ODPC)',
    jurisdiction: 'Kenya (National)',
    industry: 'All Business Verticals',
    effective_from: '2025-01-01',
    expiry_date: null,
    version: 1,
    verification_status: 'NEEDS_VERIFICATION',
    due_cadence: 'NEEDS_VERIFICATION',
    due_day_of_month: null,
    lead_alert_days: 30,
    fee_minor: 0,
    required_data: [
      {
        key: 'registration_number',
        label: 'ODPC Registration Certificate No. (User-Entered, NEEDS_VERIFICATION)',
        field_type: 'text',
        required: true,
      },
      {
        key: 'data_role',
        label: 'Role (Data Controller / Data Processor / Both)',
        field_type: 'select',
        required: true,
        options: ['Data Controller', 'Data Processor', 'Both', 'Threshold Review Pending'],
      },
    ],
    validation_rule: {
      mode: 'ALL_OF',
      rules: [
        {
          kind: 'REQUIRED_FIELDS',
          fields: ['registration_number', 'data_role'],
          message: 'Record ODPC registration certificate number and role assessment.',
        },
        { kind: 'EXPIRY_NOT_PASSED', field: 'expiry_date' },
        {
          kind: 'MIN_EVIDENCE',
          count: 1,
          message: 'Upload ODPC registration certificate or written threshold/exemption assessment.',
        },
      ],
    },
    evidence_required: [
      {
        code: 'ODPC_CERT',
        label: 'ODPC Certificate of Registration / Privacy Notice (NEEDS_VERIFICATION)',
        required: true,
      },
    ],
    applicability_criteria: {
      industries: ['*'],
      counties: ['*'],
      legal_entity_types: [
        'SOLE_PROPRIETOR',
        'PARTNERSHIP',
        'LIMITED_COMPANY',
        'SACCO_COOP',
        'NGO_TRUST',
      ],
      licence_statuses: ['*'],
      requires_personal_data_processing: true,
    },
    checklist_template: [
      {
        item_key: 'odpc_threshold_check',
        title: '[NEEDS_VERIFICATION] Assess ODPC mandatory registration applicability',
        description: 'Confirm whether your sector, turnover, or headcount requires ODPC registration under the Data Protection Act.',
      },
      {
        item_key: 'odpc_privacy_notice',
        title: '[NEEDS_VERIFICATION] Publish customer/patient/staff privacy notice',
        description: 'Verify privacy notice and consent records for customer, loyalty, CCTV, or patient data.',
      },
      {
        item_key: 'odpc_cert_upload',
        title: '[NEEDS_VERIFICATION] Upload ODPC registration certificate & renewal date',
        description: 'Store certificate copy and confirm renewal schedule.',
        required_evidence_code: 'ODPC_CERT',
      },
    ],
    notes: 'NEEDS_VERIFICATION: Confirm registration thresholds, fees, and renewal terms directly with ODPC.',
  },
  {
    pack_code: 'NSSF',
    identifier: 'KE-NSSF-EMPLOYER-V1',
    title: 'NSSF Employer Contribution & Remittance Pack (NEEDS_VERIFICATION)',
    authority: 'National Social Security Fund (NSSF)',
    jurisdiction: 'Kenya (National)',
    industry: 'All Employers',
    effective_from: '2025-01-01',
    expiry_date: null,
    version: 1,
    verification_status: 'NEEDS_VERIFICATION',
    due_cadence: 'NEEDS_VERIFICATION',
    due_day_of_month: null,
    lead_alert_days: 15,
    fee_minor: 0,
    required_data: [
      {
        key: 'registration_number',
        label: 'NSSF Employer Code (User-Entered, NEEDS_VERIFICATION)',
        field_type: 'text',
        required: true,
      },
    ],
    validation_rule: {
      mode: 'ALL_OF',
      rules: [
        { kind: 'REQUIRED_FIELDS', fields: ['registration_number'] },
        { kind: 'MIN_EVIDENCE', count: 1 },
      ],
    },
    evidence_required: [
      {
        code: 'NSSF_REG_OR_RECEIPT',
        label: 'NSSF Employer Registration / Monthly Remittance Receipt (NEEDS_VERIFICATION)',
        required: true,
      },
    ],
    applicability_criteria: {
      industries: ['*'],
      counties: ['*'],
      legal_entity_types: [
        'SOLE_PROPRIETOR',
        'PARTNERSHIP',
        'LIMITED_COMPANY',
        'SACCO_COOP',
        'NGO_TRUST',
      ],
      licence_statuses: ['*'],
      requires_employees: true,
    },
    checklist_template: [
      {
        item_key: 'nssf_employer_code',
        title: '[NEEDS_VERIFICATION] Confirm NSSF Employer Code & employee member numbers',
        description: 'Verify employer registration and Tier I/II contribution rules directly with NSSF.',
        required_evidence_code: 'NSSF_REG_OR_RECEIPT',
      },
      {
        item_key: 'nssf_monthly_remittance',
        title: '[NEEDS_VERIFICATION] Confirm official monthly remittance deadline & upload receipt',
        description: 'Do not rely on unverified dates — enter and confirm NSSF monthly due day.',
      },
    ],
    notes: 'NEEDS_VERIFICATION: Confirm contribution tiers, caps, and statutory due date directly with NSSF.',
  },
  {
    pack_code: 'SHIF',
    identifier: 'KE-SHIF-SHA-V1',
    title: 'Social Health Insurance Fund (SHIF / SHA) Pack (NEEDS_VERIFICATION)',
    authority: 'Social Health Authority (SHA / SHIF)',
    jurisdiction: 'Kenya (National)',
    industry: 'All Employers',
    effective_from: '2025-01-01',
    expiry_date: null,
    version: 1,
    verification_status: 'NEEDS_VERIFICATION',
    due_cadence: 'NEEDS_VERIFICATION',
    due_day_of_month: null,
    lead_alert_days: 15,
    fee_minor: 0,
    required_data: [
      {
        key: 'registration_number',
        label: 'SHA / SHIF Employer Code (User-Entered, NEEDS_VERIFICATION)',
        field_type: 'text',
        required: true,
      },
    ],
    validation_rule: {
      mode: 'ALL_OF',
      rules: [
        { kind: 'REQUIRED_FIELDS', fields: ['registration_number'] },
        { kind: 'MIN_EVIDENCE', count: 1 },
      ],
    },
    evidence_required: [
      {
        code: 'SHIF_EMPLOYER_PROOF',
        label: 'SHA Employer Registration / Remittance Proof (NEEDS_VERIFICATION)',
        required: true,
      },
    ],
    applicability_criteria: {
      industries: ['*'],
      counties: ['*'],
      legal_entity_types: [
        'SOLE_PROPRIETOR',
        'PARTNERSHIP',
        'LIMITED_COMPANY',
        'SACCO_COOP',
        'NGO_TRUST',
      ],
      licence_statuses: ['*'],
      requires_employees: true,
    },
    checklist_template: [
      {
        item_key: 'shif_employer_portal',
        title: '[NEEDS_VERIFICATION] Confirm SHA/SHIF employer onboarding & staff roster',
        description: 'Verify current SHIF rate, minimum thresholds, and staff registration on the SHA employer portal.',
        required_evidence_code: 'SHIF_EMPLOYER_PROOF',
      },
      {
        item_key: 'shif_monthly_remittance',
        title: '[NEEDS_VERIFICATION] Verify monthly SHIF deduction & remittance due date',
        description: 'Confirm statutory remittance date and upload payment confirmation.',
      },
    ],
    notes: 'NEEDS_VERIFICATION: Confirm contribution percentage, minimums, and due dates directly with SHA.',
  },
  {
    pack_code: 'HOUSING_LEVY',
    identifier: 'KE-HOUSING-LEVY-V1',
    title: 'Affordable Housing Levy Employer Pack (NEEDS_VERIFICATION)',
    authority: 'Kenya Revenue Authority / Affordable Housing Board',
    jurisdiction: 'Kenya (National)',
    industry: 'All Employers',
    effective_from: '2025-01-01',
    expiry_date: null,
    version: 1,
    verification_status: 'NEEDS_VERIFICATION',
    due_cadence: 'NEEDS_VERIFICATION',
    due_day_of_month: null,
    lead_alert_days: 15,
    fee_minor: 0,
    required_data: [
      {
        key: 'registration_number',
        label: 'KRA PAYE / Housing Levy Obligation Ref (User-Entered, NEEDS_VERIFICATION)',
        field_type: 'text',
        required: true,
      },
    ],
    validation_rule: {
      mode: 'ALL_OF',
      rules: [
        { kind: 'REQUIRED_FIELDS', fields: ['registration_number'] },
        { kind: 'MIN_EVIDENCE', count: 1 },
      ],
    },
    evidence_required: [
      {
        code: 'HOUSING_LEVY_RETURN',
        label: 'iTax P10 / Affordable Housing Levy Remittance Slip (NEEDS_VERIFICATION)',
        required: true,
      },
    ],
    applicability_criteria: {
      industries: ['*'],
      counties: ['*'],
      legal_entity_types: [
        'SOLE_PROPRIETOR',
        'PARTNERSHIP',
        'LIMITED_COMPANY',
        'SACCO_COOP',
        'NGO_TRUST',
      ],
      licence_statuses: ['*'],
      requires_employees: true,
    },
    checklist_template: [
      {
        item_key: 'ahl_payroll_config',
        title: '[NEEDS_VERIFICATION] Verify employer & employee Affordable Housing Levy rate in iTax',
        description: 'Confirm applicable statutory rate and taxable gross pay rules before running payroll.',
      },
      {
        item_key: 'ahl_monthly_slip',
        title: '[NEEDS_VERIFICATION] Upload monthly P10 / AHL remittance confirmation',
        description: 'Confirm remittance due date and retain payment receipt.',
        required_evidence_code: 'HOUSING_LEVY_RETURN',
      },
    ],
    notes: 'NEEDS_VERIFICATION: Confirm statutory levy rate, employer match, and due date with KRA.',
  },
  {
    pack_code: 'PPB',
    identifier: 'KE-PPB-PHARMACY-V1',
    title: 'Pharmacy and Poisons Board (PPB) Licensing Pack (NEEDS_VERIFICATION)',
    authority: 'Pharmacy and Poisons Board (PPB)',
    jurisdiction: 'Kenya (National)',
    industry: 'Pharmacy & Chemists',
    effective_from: '2025-01-01',
    expiry_date: null,
    version: 1,
    verification_status: 'NEEDS_VERIFICATION',
    due_cadence: 'NEEDS_VERIFICATION',
    due_day_of_month: null,
    lead_alert_days: 45,
    fee_minor: 0,
    required_data: [
      {
        key: 'registration_number',
        label: 'PPB Premises Licence Number (User-Entered, NEEDS_VERIFICATION)',
        field_type: 'text',
        required: true,
      },
      {
        key: 'superintendent_licence_no',
        label: 'Superintendent Pharmacist / PharmTech Practising Licence No.',
        field_type: 'text',
        required: true,
      },
    ],
    validation_rule: {
      mode: 'ALL_OF',
      rules: [
        {
          kind: 'REQUIRED_FIELDS',
          fields: ['registration_number', 'superintendent_licence_no'],
        },
        { kind: 'EXPIRY_NOT_PASSED', field: 'expiry_date' },
        { kind: 'MIN_EVIDENCE', count: 1 },
      ],
    },
    evidence_required: [
      {
        code: 'PPB_PREMISES_LICENCE',
        label: 'PPB Annual Premises Registration Certificate (NEEDS_VERIFICATION)',
        required: true,
      },
      {
        code: 'PPB_SUPERINTENDENT_PRACTISING',
        label: 'Superintendent Practising Licence',
        required: true,
      },
    ],
    applicability_criteria: {
      industries: ['Pharmacy & Chemists'],
      conditional_industries: ['Agrovet & Farm'],
      counties: ['*'],
      legal_entity_types: ['*'],
      licence_statuses: ['*'],
      requires_controlled_or_regulated_goods: true,
    },
    checklist_template: [
      {
        item_key: 'ppb_premises_licence',
        title: '[NEEDS_VERIFICATION] Verify current PPB Premises Licence & expiry date',
        description: 'Confirm annual PPB premises registration and display requirement.',
        required_evidence_code: 'PPB_PREMISES_LICENCE',
      },
      {
        item_key: 'ppb_superintendent_credential',
        title: '[NEEDS_VERIFICATION] Verify named Superintendent Practising Licence',
        description: 'Ensure active practitioner licence matches assigned dispensing superintendent.',
        required_evidence_code: 'PPB_SUPERINTENDENT_PRACTISING',
      },
      {
        item_key: 'ppb_controlled_register',
        title: '[NEEDS_VERIFICATION] Confirm controlled medicine & cold-chain record protocol',
        description: 'Verify inspection readiness of controlled register, batch recalls, and temperature logs.',
      },
    ],
    notes: 'NEEDS_VERIFICATION: Confirm PPB licensing schedules, fees, and inspection requirements directly with PPB.',
  },
  {
    pack_code: 'PCPB',
    identifier: 'KE-PCPB-AGROCHEM-V1',
    title: 'Pest Control Products Board (PCPB) Premises & Stockist Pack (NEEDS_VERIFICATION)',
    authority: 'Pest Control Products Board (PCPB)',
    jurisdiction: 'Kenya (National)',
    industry: 'Agrovet & Farm',
    effective_from: '2025-01-01',
    expiry_date: null,
    version: 1,
    verification_status: 'NEEDS_VERIFICATION',
    due_cadence: 'NEEDS_VERIFICATION',
    due_day_of_month: null,
    lead_alert_days: 45,
    fee_minor: 0,
    required_data: [
      {
        key: 'registration_number',
        label: 'PCPB Premises / Dealer Licence Number (User-Entered, NEEDS_VERIFICATION)',
        field_type: 'text',
        required: true,
      },
      {
        key: 'trained_attendant_cert',
        label: 'Trained Agro-Dealer / Attendant Certificate Ref',
        field_type: 'text',
        required: false,
      },
    ],
    validation_rule: {
      mode: 'ALL_OF',
      rules: [
        { kind: 'REQUIRED_FIELDS', fields: ['registration_number'] },
        { kind: 'EXPIRY_NOT_PASSED', field: 'expiry_date' },
        { kind: 'MIN_EVIDENCE', count: 1 },
      ],
    },
    evidence_required: [
      {
        code: 'PCPB_PREMISES_LICENCE',
        label: 'PCPB Annual Premises / Stockist Licence (NEEDS_VERIFICATION)',
        required: true,
      },
    ],
    applicability_criteria: {
      industries: ['Agrovet & Farm'],
      conditional_industries: ['Wholesalers & Distributors', 'Groceries'],
      counties: ['*'],
      legal_entity_types: ['*'],
      licence_statuses: ['*'],
    },
    checklist_template: [
      {
        item_key: 'pcpb_premises_permit',
        title: '[NEEDS_VERIFICATION] Confirm PCPB premises licence & renewal date',
        description: 'Upload PCPB premises permit and confirm annual renewal fee directly with PCPB.',
        required_evidence_code: 'PCPB_PREMISES_LICENCE',
      },
      {
        item_key: 'pcpb_product_registration_audit',
        title: '[NEEDS_VERIFICATION] Confirm stocked pest control products carry user-verified PCPB reg nos.',
        description: 'Check Agrovet catalogue registration references and storage separation rules.',
      },
    ],
    notes: 'NEEDS_VERIFICATION: Confirm PCPB licensing terms and approved product list directly with PCPB.',
  },
  {
    pack_code: 'CA',
    identifier: 'KE-CA-TELECOM-V1',
    title: 'Communications Authority (CA) Licensing Pack (NEEDS_VERIFICATION)',
    authority: 'Communications Authority of Kenya (CA)',
    jurisdiction: 'Kenya (National)',
    industry: 'ISPs',
    effective_from: '2025-01-01',
    expiry_date: null,
    version: 1,
    verification_status: 'NEEDS_VERIFICATION',
    due_cadence: 'NEEDS_VERIFICATION',
    due_day_of_month: null,
    lead_alert_days: 45,
    fee_minor: 0,
    required_data: [
      {
        key: 'registration_number',
        label: 'CA Licence / Type Approval Number (User-Entered, NEEDS_VERIFICATION)',
        field_type: 'text',
        required: true,
      },
      {
        key: 'ca_licence_category',
        label: 'Licence Category (e.g. NFP / ASP / Courier / Equipment Vendor)',
        field_type: 'text',
        required: true,
      },
    ],
    validation_rule: {
      mode: 'ALL_OF',
      rules: [
        {
          kind: 'REQUIRED_FIELDS',
          fields: ['registration_number', 'ca_licence_category'],
        },
        { kind: 'EXPIRY_NOT_PASSED', field: 'expiry_date' },
        { kind: 'MIN_EVIDENCE', count: 1 },
      ],
    },
    evidence_required: [
      {
        code: 'CA_LICENCE_CERT',
        label: 'Communications Authority Licence / Type Approval Certificate (NEEDS_VERIFICATION)',
        required: true,
      },
    ],
    applicability_criteria: {
      industries: ['ISPs'],
      conditional_industries: ['Electronics', 'Travelling & Transport'],
      counties: ['*'],
      legal_entity_types: ['*'],
      licence_statuses: ['*'],
    },
    checklist_template: [
      {
        item_key: 'ca_licence_category',
        title: '[NEEDS_VERIFICATION] Confirm applicable CA licence category (NFP/ASP/Equipment/Courier)',
        description: 'Verify exact CA licensing class, annual operating fees, and spectrum/type approvals.',
        required_evidence_code: 'CA_LICENCE_CERT',
      },
      {
        item_key: 'ca_annual_returns',
        title: '[NEEDS_VERIFICATION] Confirm CA quarterly/annual compliance return dates',
        description: 'Verify reporting deadlines directly with the Communications Authority.',
      },
    ],
    notes: 'NEEDS_VERIFICATION: Confirm CA licence categories, type approvals, and fee obligations directly with CA.',
  },
  {
    pack_code: 'EPRA',
    identifier: 'KE-EPRA-ENERGY-V1',
    title: 'EPRA Energy, Solar, LPG & Petroleum Pack (NEEDS_VERIFICATION)',
    authority: 'Energy and Petroleum Regulatory Authority (EPRA)',
    jurisdiction: 'Kenya (National)',
    industry: 'Energy',
    effective_from: '2025-01-01',
    expiry_date: null,
    version: 1,
    verification_status: 'NEEDS_VERIFICATION',
    due_cadence: 'NEEDS_VERIFICATION',
    due_day_of_month: null,
    lead_alert_days: 45,
    fee_minor: 0,
    required_data: [
      {
        key: 'registration_number',
        label: 'EPRA Business / Contractor / Station Licence No. (NEEDS_VERIFICATION)',
        field_type: 'text',
        required: true,
      },
      {
        key: 'epra_licence_class',
        label: 'EPRA Licence Class (Solar PV / LPG / Petroleum Retail / Electrical)',
        field_type: 'text',
        required: true,
      },
    ],
    validation_rule: {
      mode: 'ALL_OF',
      rules: [
        { kind: 'REQUIRED_FIELDS', fields: ['registration_number', 'epra_licence_class'] },
        { kind: 'EXPIRY_NOT_PASSED', field: 'expiry_date' },
        { kind: 'MIN_EVIDENCE', count: 1 },
      ],
    },
    evidence_required: [
      {
        code: 'EPRA_LICENCE',
        label: 'EPRA Contractor / Vendor / Petroleum / LPG Licence (NEEDS_VERIFICATION)',
        required: true,
      },
    ],
    applicability_criteria: {
      industries: ['Energy'],
      conditional_industries: ['Utilities & Tools', 'Building & Construction', 'Real Estate'],
      counties: ['*'],
      legal_entity_types: ['*'],
      licence_statuses: ['*'],
    },
    checklist_template: [
      {
        item_key: 'epra_licence_verification',
        title: '[NEEDS_VERIFICATION] Verify EPRA business & technician licence numbers',
        description: 'Confirm EPRA solar/electrical/LPG/fuel licence class and expiry dates.',
        required_evidence_code: 'EPRA_LICENCE',
      },
      {
        item_key: 'epra_safety_calibration',
        title: '[NEEDS_VERIFICATION] Confirm safety & calibration inspection certificates',
        description: 'Verify Weights & Measures / safety / NEMA / EPRA clearances where applicable.',
      },
    ],
    notes: 'NEEDS_VERIFICATION: Confirm EPRA licence classes, technician certs, and renewal dates directly with EPRA.',
  },
  {
    pack_code: 'NTSA',
    identifier: 'KE-NTSA-TRANSPORT-V1',
    title: 'NTSA Fleet, PSV & Commercial Transport Pack (NEEDS_VERIFICATION)',
    authority: 'National Transport and Safety Authority (NTSA)',
    jurisdiction: 'Kenya (National)',
    industry: 'Travelling & Transport',
    effective_from: '2025-01-01',
    expiry_date: null,
    version: 1,
    verification_status: 'NEEDS_VERIFICATION',
    due_cadence: 'NEEDS_VERIFICATION',
    due_day_of_month: null,
    lead_alert_days: 30,
    fee_minor: 0,
    required_data: [
      {
        key: 'registration_number',
        label: 'NTSA Operator / SACCO / RSL Licence Ref (User-Entered, NEEDS_VERIFICATION)',
        field_type: 'text',
        required: true,
      },
      {
        key: 'vehicle_count',
        label: 'Active Commercial / PSV Vehicles Covered',
        field_type: 'number',
        required: true,
      },
    ],
    validation_rule: {
      mode: 'ALL_OF',
      rules: [
        { kind: 'REQUIRED_FIELDS', fields: ['registration_number', 'vehicle_count'] },
        { kind: 'EXPIRY_NOT_PASSED', field: 'expiry_date' },
        { kind: 'MIN_EVIDENCE', count: 1 },
      ],
    },
    evidence_required: [
      {
        code: 'NTSA_RSL_OR_INSPECTION',
        label: 'NTSA RSL / Inspection / Speed Governor / PSV Certificate (NEEDS_VERIFICATION)',
        required: true,
      },
    ],
    applicability_criteria: {
      industries: ['Travelling & Transport'],
      conditional_industries: [
        'Wholesalers & Distributors',
        'Building & Construction',
        'Events & Planners',
        'Real Estate',
      ],
      counties: ['*'],
      legal_entity_types: ['*'],
      licence_statuses: ['*'],
    },
    checklist_template: [
      {
        item_key: 'ntsa_rsl_inspection',
        title: '[NEEDS_VERIFICATION] Confirm NTSA inspection & Road Service Licence (RSL) dates',
        description: 'Verify annual vehicle inspection, speed governor certs, and PSV/commercial badges via NTSA TIMS.',
        required_evidence_code: 'NTSA_RSL_OR_INSPECTION',
      },
      {
        item_key: 'ntsa_driver_badges',
        title: '[NEEDS_VERIFICATION] Verify driver licences, PSV badges & insurance stickers',
        description: 'Confirm driver endorsement validity and fleet insurance expiry dates.',
      },
    ],
    notes: 'NEEDS_VERIFICATION: Confirm NTSA TIMS inspection, RSL, and PSV rules directly with NTSA.',
  },
  {
    pack_code: 'COUNTY_PERMIT',
    identifier: 'KE-COUNTY-PERMITS-V1',
    title: 'County Single Business Permit & Local Clearances (NEEDS_VERIFICATION)',
    authority: 'County Government Revenue & Licensing Directorate',
    jurisdiction: 'Kenya (County Level)',
    industry: 'All Business Verticals',
    effective_from: '2025-01-01',
    expiry_date: null,
    version: 1,
    verification_status: 'NEEDS_VERIFICATION',
    due_cadence: 'NEEDS_VERIFICATION',
    due_day_of_month: null,
    lead_alert_days: 30,
    fee_minor: 0,
    required_data: [
      {
        key: 'registration_number',
        label: 'County Unified Business Permit / SBP No. (User-Entered, NEEDS_VERIFICATION)',
        field_type: 'text',
        required: true,
      },
      {
        key: 'county_name',
        label: 'Issuing County Government',
        field_type: 'text',
        required: true,
      },
    ],
    validation_rule: {
      mode: 'ALL_OF',
      rules: [
        { kind: 'REQUIRED_FIELDS', fields: ['registration_number', 'county_name'] },
        { kind: 'EXPIRY_NOT_PASSED', field: 'expiry_date' },
        { kind: 'MIN_EVIDENCE', count: 1 },
      ],
    },
    evidence_required: [
      {
        code: 'COUNTY_SBP',
        label: 'County Single / Unified Business Permit PDF (NEEDS_VERIFICATION)',
        required: true,
      },
      {
        code: 'COUNTY_FIRE_HEALTH',
        label: 'County Fire Safety / Public Health / Food Handler Certificate',
        required: false,
      },
    ],
    applicability_criteria: {
      industries: ['*'],
      counties: ['*'],
      legal_entity_types: ['*'],
      licence_statuses: ['*'],
    },
    checklist_template: [
      {
        item_key: 'county_sbp_permit',
        title: '[NEEDS_VERIFICATION] Verify County Single Business Permit & Finance Act category',
        description: 'Confirm county SBP fee schedule, sub-county zoning, and annual renewal deadline.',
        required_evidence_code: 'COUNTY_SBP',
      },
      {
        item_key: 'county_fire_and_health',
        title: '[NEEDS_VERIFICATION] Verify Fire Safety & Public Health / Food Handler clearances',
        description: 'Confirm whether fire clearance, signage permit, or public health certs apply in your County.',
        required_evidence_code: 'COUNTY_FIRE_HEALTH',
      },
    ],
    notes: 'NEEDS_VERIFICATION: County permit fees and renewal dates vary by County Finance Act — verify with your County.',
  },
];

export function buildSeedHistoryEntry(nowIso: string): ComplianceRuleHistoryEntry[] {
  return [
    {
      version: 1,
      action: 'SEEDED_NEEDS_VERIFICATION',
      actor_uid: 'system_seed',
      actor_name: 'Maze Regulatory Template Seed',
      actor_role: 'system',
      at: nowIso,
      note: 'Seeded template row marked NEEDS_VERIFICATION. Confirm official authority rules, thresholds, fees, and due dates before relying on it.',
    },
  ];
}
