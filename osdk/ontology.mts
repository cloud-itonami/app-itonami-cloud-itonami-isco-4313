import {
  defineCreateObjectAction,
  defineInterface,
  defineLink,
  defineObject,
  defineSharedPropertyType,
} from "@osdk/maker";

const str = () => ({ type: "string" as const });
const int = () => ({ type: "integer" as const });
const dbl = () => ({ type: "double" as const });
const bool = () => ({ type: "boolean" as const });
const ts = () => ({ type: "timestamp" as const });

const oneOf = (values: readonly string[]) => ({
  type: "oneOf" as const,
  oneOf: values.map((value) => ({
    label: value,
    value: { type: "string" as const, string: value },
  })),
});

const reqStr = () => ({ customParameterType: "string" as const, required: true });
const reqInt = () => ({ customParameterType: "integer" as const, required: true });
const reqDbl = () => ({ customParameterType: "double" as const, required: true });
const reqBool = () => ({ customParameterType: "boolean" as const, required: true });
const reqTs = () => ({ customParameterType: "timestamp" as const, required: true });
const reqChoice = (values: readonly string[]) => ({
  customParameterType: "string" as const,
  required: true,
  allowedValues: oneOf(values),
});

export const sptValidationDigest = defineSharedPropertyType({
  apiName: "validationDigest",
  displayName: "Validation Digest",
  type: "string",
  description: "SHA-256 digest binding VALIDATE_ONLY admission to VALIDATE_AND_EXECUTE.",
});
export const sptExecutionMode = defineSharedPropertyType({
  apiName: "executionMode",
  displayName: "Execution Mode",
  type: "string",
  description: "Palantir OSDK governed execution mode.",
});
export const sptEgressPermitted = defineSharedPropertyType({
  apiName: "egressPermitted",
  displayName: "Egress Permitted",
  type: "boolean",
  description: "Green-Cross ADR-2608130100 egress posture (false by default).",
});
export const sptGovernanceStatus = defineSharedPropertyType({
  apiName: "governanceStatus",
  displayName: "Governance Status",
  type: "string",
  description: "Fail-closed OSDK governance state.",
});

export const domainGovernedArtifact = defineInterface({
  apiName: "DomainGovernedArtifact",
  displayName: "DomainGovernedArtifact",
  description: "Common governed interface for cloud-itonami/app-itonami-cloud-itonami-isco-4313 under ADR-2608130100 and ADR-0093.",
  properties: {
    validationDigest: sptValidationDigest,
    executionMode: sptExecutionMode,
    egressPermitted: sptEgressPermitted,
    governanceStatus: sptGovernanceStatus,
  },
});

const interfaceMapping = [
  {
    implements: domainGovernedArtifact,
    propertyMapping: [
      { interfaceProperty: "validationDigest", mapsTo: "validationDigest" },
      { interfaceProperty: "executionMode", mapsTo: "executionMode" },
      { interfaceProperty: "egressPermitted", mapsTo: "egressPermitted" },
      { interfaceProperty: "governanceStatus", mapsTo: "governanceStatus" },
    ],
  },
];

export const objPayrollActor = defineObject({
  apiName: "PayrollActor",
  displayName: "Payroll Actor",
  pluralDisplayName: "Payroll Actors",
  description: "The langgraph StateGraph actor that orchestrates the payroll pipeline (intake → advise → govern → decide → commit/hold) for a community payroll run.",
  primaryKeyPropertyApiName: "entityId",
  titlePropertyApiName: "entityId",
  implementsInterfaces: interfaceMapping,
  properties: {
    entityId: str(),
    runId: str(),
    state: str(),
    startedAt: ts(),
    completedAt: ts(),
    humanApprovalRequired: bool(),
    validationDigest: str(),
    executionMode: str(),
    egressPermitted: bool(),
    governanceStatus: str(),
    createdAt: ts(),
    updatedAt: ts(),
  },
});

export const objPayrollGovernor = defineObject({
  apiName: "PayrollGovernor",
  displayName: "Payroll Governor",
  pluralDisplayName: "Payroll Governors",
  description: "The governance layer that validates, constrains, and approves payroll decisions before they are committed to the ledger.",
  primaryKeyPropertyApiName: "entityId",
  titlePropertyApiName: "entityId",
  implementsInterfaces: interfaceMapping,
  properties: {
    entityId: str(),
    policyVersion: str(),
    decision: str(),
    rationale: str(),
    decidedAt: ts(),
    validationDigest: str(),
    executionMode: str(),
    egressPermitted: bool(),
    governanceStatus: str(),
    createdAt: ts(),
    updatedAt: ts(),
  },
});

export const objChinginDaicho = defineObject({
  apiName: "ChinginDaicho",
  displayName: "Chingin Daicho (Wage Ledger Entry)",
  pluralDisplayName: "Chingin Daicho (Wage Ledger Entry)s",
  description: "A single wage ledger entry recording the gross pay (chingin) for a payee in a given period, including deductions and net amount.",
  primaryKeyPropertyApiName: "entityId",
  titlePropertyApiName: "entityId",
  implementsInterfaces: interfaceMapping,
  properties: {
    entityId: str(),
    payeeId: str(),
    period: str(),
    grossAmount: dbl(),
    netAmount: dbl(),
    currency: str(),
    validationDigest: str(),
    executionMode: str(),
    egressPermitted: bool(),
    governanceStatus: str(),
    createdAt: ts(),
    updatedAt: ts(),
  },
});

export const objPayee = defineObject({
  apiName: "Payee",
  displayName: "Payee (Shiwake)",
  pluralDisplayName: "Payee (Shiwake)s",
  description: "An individual receiving wages from the community payroll service, with associated tax and social insurance registration.",
  primaryKeyPropertyApiName: "entityId",
  titlePropertyApiName: "entityId",
  implementsInterfaces: interfaceMapping,
  properties: {
    entityId: str(),
    displayName: str(),
    myNumber: str(),
    socialInsuranceNumber: str(),
    registeredAt: ts(),
    active: bool(),
    validationDigest: str(),
    executionMode: str(),
    egressPermitted: bool(),
    governanceStatus: str(),
    createdAt: ts(),
    updatedAt: ts(),
  },
});

export const objTaxDeduction = defineObject({
  apiName: "TaxDeduction",
  displayName: "Tax Deduction (Juminzei / Shakai Hoken)",
  pluralDisplayName: "Tax Deduction (Juminzei / Shakai Hoken)s",
  description: "A tax or social insurance deduction record applied to a payee's gross wage, covering income tax (juminzei) and social insurance (shakai hoken) components.",
  primaryKeyPropertyApiName: "entityId",
  titlePropertyApiName: "entityId",
  implementsInterfaces: interfaceMapping,
  properties: {
    entityId: str(),
    deductionType: str(),
    amount: dbl(),
    rate: dbl(),
    appliedPeriod: str(),
    validationDigest: str(),
    executionMode: str(),
    egressPermitted: bool(),
    governanceStatus: str(),
    createdAt: ts(),
    updatedAt: ts(),
  },
});

export const objPayslip = defineObject({
  apiName: "Payslip",
  displayName: "Payslip (Gensen)",
  pluralDisplayName: "Payslip (Gensen)s",
  description: "A generated payslip document summarizing a payee's wage, deductions, and net pay for a given period.",
  primaryKeyPropertyApiName: "entityId",
  titlePropertyApiName: "entityId",
  implementsInterfaces: interfaceMapping,
  properties: {
    entityId: str(),
    payeeId: str(),
    period: str(),
    generatedAt: ts(),
    deliveryMethod: str(),
    validationDigest: str(),
    executionMode: str(),
    egressPermitted: bool(),
    governanceStatus: str(),
    createdAt: ts(),
    updatedAt: ts(),
  },
});

export const linkPayeeWageLedgerEntries = defineLink({
  apiName: "payeeWageLedgerEntries",
  one: {
    object: objPayee,
    metadata: {
      apiName: "wageLedgerEntries",
      displayName: "wageLedgerEntries",
      pluralDisplayName: "wageLedgerEntries",
      visibility: "NORMAL",
    },
  },
  toMany: {
    object: objChinginDaicho,
    metadata: {
      apiName: "payee",
      displayName: "payee",
      pluralDisplayName: "payee",
      visibility: "NORMAL",
    },
  },
  manyForeignKeyProperty: "entityId",
});

export const linkWageLedgerDeductions = defineLink({
  apiName: "wageLedgerDeductions",
  one: {
    object: objChinginDaicho,
    metadata: {
      apiName: "deductions",
      displayName: "deductions",
      pluralDisplayName: "deductions",
      visibility: "NORMAL",
    },
  },
  toMany: {
    object: objTaxDeduction,
    metadata: {
      apiName: "wageLedgerEntry",
      displayName: "wageLedgerEntry",
      pluralDisplayName: "wageLedgerEntry",
      visibility: "NORMAL",
    },
  },
  manyForeignKeyProperty: "entityId",
});

export const linkPayeePayslips = defineLink({
  apiName: "payeePayslips",
  one: {
    object: objPayee,
    metadata: {
      apiName: "payslips",
      displayName: "payslips",
      pluralDisplayName: "payslips",
      visibility: "NORMAL",
    },
  },
  toMany: {
    object: objPayslip,
    metadata: {
      apiName: "payee",
      displayName: "payee",
      pluralDisplayName: "payee",
      visibility: "NORMAL",
    },
  },
  manyForeignKeyProperty: "entityId",
});

export const linkGovernorDecisions = defineLink({
  apiName: "governorDecisions",
  one: {
    object: objPayrollGovernor,
    metadata: {
      apiName: "governedActors",
      displayName: "governedActors",
      pluralDisplayName: "governedActors",
      visibility: "NORMAL",
    },
  },
  toMany: {
    object: objPayrollActor,
    metadata: {
      apiName: "governingGovernor",
      displayName: "governingGovernor",
      pluralDisplayName: "governingGovernor",
      visibility: "NORMAL",
    },
  },
  manyForeignKeyProperty: "entityId",
});

export const linkActorLedgerEntries = defineLink({
  apiName: "actorLedgerEntries",
  one: {
    object: objPayrollActor,
    metadata: {
      apiName: "producedLedgerEntries",
      displayName: "producedLedgerEntries",
      pluralDisplayName: "producedLedgerEntries",
      visibility: "NORMAL",
    },
  },
  toMany: {
    object: objChinginDaicho,
    metadata: {
      apiName: "producingActor",
      displayName: "producingActor",
      pluralDisplayName: "producingActor",
      visibility: "NORMAL",
    },
  },
  manyForeignKeyProperty: "entityId",
});

export const actionInitiatePayrollRun = defineCreateObjectAction({
  objectType: objPayrollActor,
  apiName: "initiate-payroll-run",
  displayName: "Initiate Payroll Run",
  description: "Creates a new PayrollActor instance and transitions it to the intake state, beginning the payroll pipeline for a given period.",
  status: "active",
  parameterConfiguration: {
    entityId: reqStr(),
    runId: reqStr(),
    state: reqStr(),
    startedAt: reqTs(),
    egressPermitted: reqBool(),
    executionMode: reqChoice(["VALIDATE_ONLY", "VALIDATE_AND_EXECUTE"]),
    validationDigest: reqStr(),
    governanceStatus: reqChoice(["admitted", "passed", "recorded", "blocked"]),
    createdAt: reqTs(),
  },
});

export const actionApproveGovernorDecision = defineCreateObjectAction({
  objectType: objPayrollGovernor,
  apiName: "approve-governor-decision",
  displayName: "Approve Governor Decision",
  description: "Records a human-approval interrupt resolution, setting the governor decision to approve and allowing the actor to proceed to commit.",
  status: "active",
  parameterConfiguration: {
    entityId: reqStr(),
    policyVersion: reqStr(),
    decision: reqStr(),
    rationale: reqStr(),
    egressPermitted: reqBool(),
    executionMode: reqChoice(["VALIDATE_ONLY", "VALIDATE_AND_EXECUTE"]),
    validationDigest: reqStr(),
    governanceStatus: reqChoice(["admitted", "passed", "recorded", "blocked"]),
    createdAt: reqTs(),
  },
});

export const actionGeneratePayslip = defineCreateObjectAction({
  objectType: objPayslip,
  apiName: "generate-payslip",
  displayName: "Generate Payslip",
  description: "Generates a new Payslip artifact for a payee based on their ChinginDaicho ledger entries and associated TaxDeduction records.",
  status: "active",
  parameterConfiguration: {
    entityId: reqStr(),
    payeeId: reqStr(),
    period: reqStr(),
    generatedAt: reqTs(),
    egressPermitted: reqBool(),
    executionMode: reqChoice(["VALIDATE_ONLY", "VALIDATE_AND_EXECUTE"]),
    validationDigest: reqStr(),
    governanceStatus: reqChoice(["admitted", "passed", "recorded", "blocked"]),
    createdAt: reqTs(),
  },
});

export const actionRegisterPayee = defineCreateObjectAction({
  objectType: objPayee,
  apiName: "register-payee",
  displayName: "Register Payee",
  description: "Registers a new payee (shiwake) in the payroll system with their My Number and social insurance details.",
  status: "active",
  parameterConfiguration: {
    entityId: reqStr(),
    displayName: reqStr(),
    myNumber: reqStr(),
    socialInsuranceNumber: reqStr(),
    egressPermitted: reqBool(),
    executionMode: reqChoice(["VALIDATE_ONLY", "VALIDATE_AND_EXECUTE"]),
    validationDigest: reqStr(),
    governanceStatus: reqChoice(["admitted", "passed", "recorded", "blocked"]),
    createdAt: reqTs(),
  },
});

export const actionApplyTaxDeduction = defineCreateObjectAction({
  objectType: objTaxDeduction,
  apiName: "apply-tax-deduction",
  displayName: "Apply Tax Deduction",
  description: "Creates a new TaxDeduction record and applies it to the corresponding ChinginDaicho, recalculating the net amount.",
  status: "active",
  parameterConfiguration: {
    entityId: reqStr(),
    deductionType: reqStr(),
    amount: reqDbl(),
    rate: reqDbl(),
    egressPermitted: reqBool(),
    executionMode: reqChoice(["VALIDATE_ONLY", "VALIDATE_AND_EXECUTE"]),
    validationDigest: reqStr(),
    governanceStatus: reqChoice(["admitted", "passed", "recorded", "blocked"]),
    createdAt: reqTs(),
  },
});
