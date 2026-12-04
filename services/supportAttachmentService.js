import * as FileSystemLegacy from 'expo-file-system/legacy';
import { Platform } from 'react-native';
import { supabase } from './supabaseClient';

const MIME_TYPES = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  pdf: 'application/pdf',
  txt: 'text/plain',
  csv: 'text/csv',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
};

function getMimeType(asset) {
  if (asset.mimeType) return asset.mimeType;
  const extension = asset.name?.split('.').pop()?.toLowerCase();
  return MIME_TYPES[extension] || 'application/octet-stream';
}

async function readFileAsBase64(uri) {
  if (Platform.OS !== 'web') {
    return FileSystemLegacy.readAsStringAsync(uri, {
      encoding: FileSystemLegacy.EncodingType.Base64,
    });
  }

  const blob = await (await fetch(uri)).blob();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
    reader.onerror = () => reject(new Error('Unable to read the selected file.'));
    reader.readAsDataURL(blob);
  });
}

function getApiBaseUrl() {
  const configuredApiUrl = process.env.EXPO_PUBLIC_API_URL?.trim();
  if (configuredApiUrl && !configuredApiUrl.includes('your-project.vercel.app')) {
    return configuredApiUrl.replace(/\/+$/, '');
  }
  if (Platform.OS === 'web' && typeof window !== 'undefined') return window.location.origin;
  return 'https://www.westcottreserve.com';
}

export async function uploadSupportAttachments(assets) {
  const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
  if (sessionError) throw sessionError;
  let token = sessionData.session?.access_token;
  if (!token) throw new Error('Your session has expired. Please sign in again.');

  const uploads = [];
  for (const asset of assets) {
    const base64 = await readFileAsBase64(asset.uri);
    const payload = JSON.stringify({ base64, mimeType: getMimeType(asset) });
    let response = await fetch(`${getApiBaseUrl()}/api/support-attachment`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: payload,
    });

    if (response.status === 401) {
      const { data: refreshed, error } = await supabase.auth.refreshSession();
      if (error || !refreshed.session?.access_token) {
        throw new Error('Your session has expired. Sign in again before uploading files.');
      }
      token = refreshed.session.access_token;
      response = await fetch(`${getApiBaseUrl()}/api/support-attachment`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: payload,
      });
    }

    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.error || `File upload failed (HTTP ${response.status}).`);
    uploads.push({
      name: asset.name || asset.fileName || 'Attachment',
      url: result.url,
      mimeType: result.mimeType,
      size: asset.size || asset.fileSize || result.size,
    });
  }
  return uploads;
}