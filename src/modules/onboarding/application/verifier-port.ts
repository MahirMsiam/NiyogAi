import type { DocumentType, Outcome } from '../domain/document';

export type VerifyInput = {
  type: DocumentType;
  /** Certificate title and year; empty for an NID. */
  claim: Record<string, unknown>;
  fileBytes: Uint8Array;
  mime: string;
  /** The decrypted NID number: it lives only inside the verify job and is never logged. */
  nidNumber?: string;
};

/** `reason` is a fixed code, never personal data. A verifier never rejects a person: a human resolves every non-match. */
export type VerifyResult = { outcome: Outcome; reason: string };

export interface DocumentVerifier {
  readonly name: string;
  verify(input: VerifyInput): Promise<VerifyResult>;
}
