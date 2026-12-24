// Stands in for the qapp-core helpers the Subscreen port uses (objectToBase64 only), on Q-Tube's own base64.
import { toBase64 } from '../core';

export const objectToBase64 = async (o: unknown): Promise<string> => toBase64(JSON.stringify(o));
