import type {
  ActionDefinition,
  ActionMetadata,
  ActionParam,
  ActionReturnTypeForOptions,
  ApplyActionOptions,
  ApplyBatchActionOptions,
} from '@osdk/client';
import { $osdkMetadata } from '../../OntologyMetadata.js';

export namespace generatePayslip {
  // Represents the definition of the parameters for the action
  export type ParamsDefinition = {
    createdAt: {
      displayName: 'CreatedAt';
      multiplicity: false;
      nullable: false;
      type: 'timestamp';
    };
    deliveryMethod: {
      displayName: 'DeliveryMethod';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    egressPermitted: {
      displayName: 'EgressPermitted';
      multiplicity: false;
      nullable: false;
      type: 'boolean';
    };
    entityId: {
      displayName: 'EntityId';
      multiplicity: false;
      nullable: false;
      type: 'string';
    };
    executionMode: {
      displayName: 'ExecutionMode';
      multiplicity: false;
      nullable: false;
      type: 'string';
    };
    generatedAt: {
      displayName: 'GeneratedAt';
      multiplicity: false;
      nullable: false;
      type: 'timestamp';
    };
    governanceStatus: {
      displayName: 'GovernanceStatus';
      multiplicity: false;
      nullable: false;
      type: 'string';
    };
    payeeId: {
      displayName: 'PayeeId';
      multiplicity: false;
      nullable: false;
      type: 'string';
    };
    period: {
      displayName: 'Period';
      multiplicity: false;
      nullable: false;
      type: 'string';
    };
    updatedAt: {
      displayName: 'UpdatedAt';
      multiplicity: false;
      nullable: true;
      type: 'timestamp';
    };
    validationDigest: {
      displayName: 'ValidationDigest';
      multiplicity: false;
      nullable: false;
      type: 'string';
    };
  };

  /**
   * Generates a new Payslip artifact for a payee based on their ChinginDaicho ledger entries and associated TaxDeduction records.
   */
  export interface Params {
    readonly createdAt: ActionParam.PrimitiveType<'timestamp'>;

    readonly deliveryMethod?: ActionParam.PrimitiveType<'string'> | null;

    readonly egressPermitted: ActionParam.PrimitiveType<'boolean'>;

    readonly entityId: ActionParam.PrimitiveType<'string'>;

    readonly executionMode: ActionParam.PrimitiveType<'string'>;

    readonly generatedAt: ActionParam.PrimitiveType<'timestamp'>;

    readonly governanceStatus: ActionParam.PrimitiveType<'string'>;

    readonly payeeId: ActionParam.PrimitiveType<'string'>;

    readonly period: ActionParam.PrimitiveType<'string'>;

    readonly updatedAt?: ActionParam.PrimitiveType<'timestamp'> | null;

    readonly validationDigest: ActionParam.PrimitiveType<'string'>;
  }

  // Represents a fqn of the action
  export interface Signatures {
    /**
     * Generates a new Payslip artifact for a payee based on their ChinginDaicho ledger entries and associated TaxDeduction records.
     */
    applyAction<OP extends ApplyActionOptions>(
      args: generatePayslip.Params,
      options?: OP,
    ): Promise<ActionReturnTypeForOptions<OP>>;

    batchApplyAction<OP extends ApplyBatchActionOptions>(
      args: ReadonlyArray<generatePayslip.Params>,
      options?: OP,
    ): Promise<ActionReturnTypeForOptions<OP>>;
  }
}

/**
 * Generates a new Payslip artifact for a payee based on their ChinginDaicho ledger entries and associated TaxDeduction records.
 *
 * **Note on null values:** _For optional parameters, explicitly providing a null value instead of undefined
 * can change the behavior of the applied action. If prefills are configured, null prevents them
 * from being applied. If a parameter modifies an object's property, null will clear the data from
 * the object, whereas undefined would not modify that property._
 * @param {ActionParam.PrimitiveType<"timestamp">} createdAt
 * @param {ActionParam.PrimitiveType<"string">} [deliveryMethod]
 * @param {ActionParam.PrimitiveType<"boolean">} egressPermitted
 * @param {ActionParam.PrimitiveType<"string">} entityId
 * @param {ActionParam.PrimitiveType<"string">} executionMode
 * @param {ActionParam.PrimitiveType<"timestamp">} generatedAt
 * @param {ActionParam.PrimitiveType<"string">} governanceStatus
 * @param {ActionParam.PrimitiveType<"string">} payeeId
 * @param {ActionParam.PrimitiveType<"string">} period
 * @param {ActionParam.PrimitiveType<"timestamp">} [updatedAt]
 * @param {ActionParam.PrimitiveType<"string">} validationDigest
 */
export interface generatePayslip extends ActionDefinition<generatePayslip.Signatures> {
  __DefinitionMetadata?: {
    apiName: 'generatePayslip';
    description: 'Generates a new Payslip artifact for a payee based on their ChinginDaicho ledger entries and associated TaxDeduction records.';
    displayName: 'Generate Payslip';
    modifiedEntities: {
      Payslip: {
        created: true;
        modified: false;
      };
    };
    parameters: generatePayslip.ParamsDefinition;
    rid: 'ri.action.generate-payslip';
    status: 'ACTIVE';
    type: 'action';
    unsanitizedApiName: 'generate-payslip';

    signatures: generatePayslip.Signatures;
  };
  apiName: 'generatePayslip';
  type: 'action';
  unsanitizedApiName: 'generate-payslip';
  osdkMetadata: typeof $osdkMetadata;
}

export const generatePayslip: generatePayslip = {
  apiName: 'generatePayslip',
  type: 'action',
  unsanitizedApiName: 'generate-payslip',
  osdkMetadata: $osdkMetadata,
};
