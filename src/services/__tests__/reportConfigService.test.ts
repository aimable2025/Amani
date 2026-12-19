import { describe, expect, it } from 'vitest';
import {
  REPORT_FORM_SCHEMA_JSON,
  getAllCategoryFormSchemas,
  getCategoryFormSchema,
  getDefaultCategoryData,
  getResolvedCategoryFields,
  getSchemaForUser,
  serializeReportFormSchema,
  validateCategoryFieldValue,
  validateCategoryFormData,
  validateFullReportSubmission,
} from '../ReportConfigService';
import type { AgentReportCategory } from '../../types/report';

const ALL_CATEGORIES: AgentReportCategory[] = [
  'comptable',
  'guichetier',
  'caisse',
  'agent_change',
  'agent_virtuel',
  'agent_terrain',
  'polyvalent',
  'autre',
];

describe('ReportConfigService', () => {
  it('expose un schéma JSON 100 % sérialisable et réversible', () => {
    const serialized = serializeReportFormSchema();
    const parsed = JSON.parse(serialized);
    expect(parsed).toEqual(REPORT_FORM_SCHEMA_JSON);
    expect(parsed.currencies).toEqual(['USD', 'CDF']);
  });

  it('fournit un schéma valide avec des champs pour chaque catégorie d’agent', () => {
    const schemas = getAllCategoryFormSchemas();
    expect(schemas).toHaveLength(ALL_CATEGORIES.length);

    for (const category of ALL_CATEGORIES) {
      const schema = getCategoryFormSchema(category);
      expect(schema.category).toBe(category);
      expect(schema.fields.length).toBeGreaterThan(0);
      expect(schema.sections.length).toBe(10);
      expect(schema.certificationStatement.length).toBeGreaterThan(10);
    }
  });

  it('sépare strictement les champs monétaires USD et CDF pour caisse et change', () => {
    const caisseFields = getCategoryFormSchema('caisse').fields;
    const receiptsUSD = caisseFields.find((f) => f.key === 'authorizedReceiptsUSD');
    const receiptsCDF = caisseFields.find((f) => f.key === 'authorizedReceiptsCDF');
    expect(receiptsUSD?.currency).toBe('USD');
    expect(receiptsCDF?.currency).toBe('CDF');

    const changeFields = getCategoryFormSchema('agent_change').fields;
    const volUSD = changeFields.find((f) => f.key === 'exchangeVolumeUSD');
    const volCDF = changeFields.find((f) => f.key === 'exchangeVolumeCDF');
    expect(volUSD?.currency).toBe('USD');
    expect(volCDF?.currency).toBe('CDF');
  });

  it('gère la visibilité et l’obligation conditionnelles (comptable & virtuel)', () => {
    const comptableNoGap = getResolvedCategoryFields('comptable', { discrepanciesCount: 0 }, 'guide');
    expect(comptableNoGap.some((f) => f.key === 'accountingCorrectiveActions')).toBe(false);

    const comptableWithGap = getResolvedCategoryFields('comptable', { discrepanciesCount: 2 }, 'guide');
    const corrective = comptableWithGap.find((f) => f.key === 'accountingCorrectiveActions');
    expect(corrective?.visible).toBe(true);
    expect(corrective?.required).toBe(true);

    const comptableInvalid = validateCategoryFormData('comptable', { discrepanciesCount: 2 }, 'guide');
    expect(comptableInvalid.valid).toBe(false);
    expect(comptableInvalid.errors.accountingCorrectiveActions).toBeTruthy();

    const comptableValid = validateCategoryFormData(
      'comptable',
      { discrepanciesCount: 2, accountingCorrectiveActions: 'Écriture régularisée' },
      'guide'
    );
    expect(comptableValid.valid).toBe(true);

    const virtualNoIssue = getResolvedCategoryFields(
      'agent_virtuel',
      { technicalIncidentsCount: 0, connectionIssuesCount: 0 },
      'guide'
    );
    expect(virtualNoIssue.some((f) => f.key === 'virtualActionsTaken')).toBe(false);

    const virtualWithIssue = getResolvedCategoryFields(
      'agent_virtuel',
      { technicalIncidentsCount: 1, connectionIssuesCount: 0 },
      'guide'
    );
    const virtualAction = virtualWithIssue.find((f) => f.key === 'virtualActionsTaken');
    expect(virtualAction?.visible).toBe(true);
    expect(virtualAction?.required).toBe(true);

    const virtualPersonalise = getResolvedCategoryFields(
      'agent_virtuel',
      { technicalIncidentsCount: 0, connectionIssuesCount: 0 },
      'personnalise'
    );
    expect(virtualPersonalise.some((f) => f.key === 'virtualActionsTaken')).toBe(true);
  });

  it('compose dynamiquement les champs polyvalents sans doublon', () => {
    const resolved = getResolvedCategoryFields(
      'polyvalent',
      { activeSelectedCategories: ['guichetier', 'caisse', 'guichetier', 'autre'] },
      'guide'
    );
    const keys = resolved.map((f) => f.key);
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys).toContain('activeSelectedCategories');
    expect(keys).toContain('otherPolyvalentActivity');
    expect(keys).toContain('tellerOperationsCount');
    expect(keys).toContain('authorizedReceiptsUSD');
    expect(keys).toContain('authorizedReceiptsCDF');
    expect(keys).toContain('customCategoryLabel');
  });

  it('valide les champs obligatoires, valeurs négatives et la catégorie autre', () => {
    const autreMissing = validateCategoryFormData('autre', {}, 'guide');
    expect(autreMissing.valid).toBe(false);
    expect(autreMissing.errors.customCategoryLabel).toBeTruthy();

    const autreValid = validateCategoryFormData('autre', { customCategoryLabel: 'Chargé Conformité' }, 'guide');
    expect(autreValid.valid).toBe(true);

    const tellerField = getCategoryFormSchema('guichetier').fields.find(
      (f) => f.key === 'clientsServedCount'
    )!;
    expect(validateCategoryFieldValue(tellerField, -5).valid).toBe(false);
    expect(validateCategoryFieldValue(tellerField, 1.5).valid).toBe(false);
    expect(validateCategoryFieldValue(tellerField, 12).valid).toBe(true);
  });

  it('génère les valeurs par défaut et résout le schéma d’un utilisateur', () => {
    const defaults = getDefaultCategoryData('agent_change');
    expect(defaults.exchangeCurrencies).toEqual(['USD', 'CDF']);
    expect(defaults.exchangeVolumeUSD).toBe(0);
    expect(defaults.exchangeVolumeCDF).toBe(0);

    const userSchema = getSchemaForUser({ function: 'comptable', role: 'agent' });
    expect(userSchema.category).toBe('comptable');
  });

  it('délègue la validation globale à reportFormConfig et applique les règles métier', () => {
    const missingCert = validateFullReportSubmission({
      category: 'guichetier',
      data: { clientsServedCount: 10 },
      title: 'Rapport guichet',
      executiveSummary: 'RAS',
      activitiesCount: 1,
      certifiedAccepted: false,
    });
    expect(missingCert.valid).toBe(false);
    expect(missingCert.error).toMatch(/déclaration d'exactitude/i);

    const invalidCategory = validateFullReportSubmission({
      category: 'comptable',
      data: { discrepanciesCount: 1 },
      title: 'Rapport comptable',
      executiveSummary: '1 écart identifié',
      activitiesCount: 1,
      certifiedAccepted: true,
    });
    expect(invalidCategory.valid).toBe(false);
    expect(invalidCategory.fieldErrors.accountingCorrectiveActions).toBeTruthy();

    const valid = validateFullReportSubmission({
      category: 'comptable',
      data: { discrepanciesCount: 1, accountingCorrectiveActions: 'Pièce retrouvée et lettrée' },
      title: 'Rapport comptable',
      executiveSummary: '1 écart corrigé',
      activitiesCount: 1,
      certifiedAccepted: true,
    });
    expect(valid.valid).toBe(true);
  });
});
