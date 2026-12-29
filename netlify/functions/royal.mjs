import { getDeployStore } from '@netlify/blobs';
import QRCode from 'qrcode';
import { createRoyalHandler } from '../royal-voting.mjs';

// Deployment-scoped: branch previews cannot change live voting or quiz data.
export default createRoyalHandler({
  getStore: () => getDeployStore({ name: 'wps-royal-voting-2026', consistency: 'strong' }),
  qrCode: link => QRCode.toDataURL(link, { width: 600, margin: 4, errorCorrectionLevel: 'M' }),
  getHostKey: () => process.env.HOST_KEY
});
