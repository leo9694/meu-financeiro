/**
 * Contracts for optional adapters. All input is untrusted until normalized,
 * reviewed and committed by the import and ledger services.
 */
export interface ExternalTransaction {
  provider: string;
  externalAccountId: string;
  externalTransactionId?: string;
  date: string;
  signedCents: number;
  description: string;
  merchant?: string;
  sourceDocumentHash?: string;
}
export interface SyncPage {
  transactions: ExternalTransaction[];
  cursor?: string;
  hasMore: boolean;
}
export interface IncrementalSource<TCredentials> {
  readonly name: string;
  sync(credentials: TCredentials, account: string, cursor?: string): Promise<SyncPage>;
}
export interface BankSource<TCredentials> extends IncrementalSource<TCredentials> {
  discoverAccounts(credentials: TCredentials): Promise<{id:string; label:string; currency:'BRL'}[]>;
}
export interface OpenFinanceSource<TConsent> extends BankSource<TConsent> {
  consentExpiresAt(consent:TConsent): Date;
}
export interface PluggySource<TConnection> extends BankSource<TConnection> {}
export interface StatementSource {
  parse(content:Uint8Array,mime:string,account:string): Promise<ExternalTransaction[]>;
}
export interface ProviderWebhook {
  verify(payload:Uint8Array, headers:Headers): Promise<{provider:string; deliveryId:string; externalAccountId:string}>;
}
export interface NotificationCaptureSource {
  normalize(payload:unknown): Promise<ExternalTransaction[]>;
}
export interface McpFinanceGateway {
  listTools(userId:string): Promise<{name:string;description:string}[]>;
  requestTool(userId:string,name:string,input:unknown): Promise<{confirmationRequired:boolean; data:unknown}>;
}
