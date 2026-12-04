import Constants from 'expo-constants';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import { supabase } from './supabaseClient';

function getPushApiBaseUrl() {
  const configuredUrl = process.env.EXPO_PUBLIC_API_URL?.trim();
  if (configuredUrl && !configuredUrl.includes('your-project.vercel.app')) {
    return configuredUrl.replace(/\/+$/, '');
  }
  if (Platform.OS === 'web' && typeof window !== 'undefined') return window.location.origin;
  return 'https://www.westcottreserve.com';
}

export async function sendPushEvent(payload) {
  const { data, error } = await supabase.auth.getSession();
  if (error) throw error;
  const accessToken = data.session?.access_token;
  if (!accessToken) throw new Error('Your session has expired. Sign in again.');

  const response = await fetch(`${getPushApiBaseUrl()}/api/admin/send-push`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(result.error || `Push service returned HTTP ${response.status}.`);
  }
  if (result.failed > 0) {
    throw new Error(result.errors?.[0] || `Push delivery failed for ${result.failed} device${result.failed === 1 ? '' : 's'}.`);
  }
  return result;
}

export async function sendTransactionPushNotification(transactionId) {
  return sendPushEvent({ type: 'transaction', transactionId });
}

function decodeVapidPublicKey(value) {
  const padding = '='.repeat((4 - (value.length % 4)) % 4);
  const base64 = `${value.replace(/-/g, '+').replace(/_/g, '/')}${padding}`;
  const raw = typeof atob === 'function'
    ? atob(base64)
    : globalThis.Buffer.from(base64, 'base64').toString('binary');
  return Uint8Array.from(raw, (character) => character.charCodeAt(0));
}

function isIosWebBrowser() {
  if (typeof navigator === 'undefined') return false;
  return /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

function isStandaloneWebApp() {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
  return navigator.standalone === true || window.matchMedia('(display-mode: standalone)').matches;
}

async function registerWebPushNotifications(userId, requestPermission) {
  if (isIosWebBrowser() && !isStandaloneWebApp()) {
    throw new Error('On iPhone or iPad, first use Share > Add to Home Screen, then open Westcott Reserve from its Home Screen icon and enable notifications here.');
  }

  if (
    typeof window === 'undefined' ||
    !window.isSecureContext ||
    !('Notification' in window) ||
    !('serviceWorker' in navigator) ||
    !('PushManager' in window)
  ) {
    throw new Error('This browser does not support background push notifications. Use an up-to-date browser over HTTPS.');
  }

  const vapidPublicKey = process.env.EXPO_PUBLIC_WEB_PUSH_VAPID_PUBLIC_KEY;
  if (!vapidPublicKey) {
    throw new Error('Browser push is not configured. Set EXPO_PUBLIC_WEB_PUSH_VAPID_PUBLIC_KEY on the website deployment.');
  }

  let permission = Notification.permission;
  if (permission !== 'granted' && requestPermission) {
    permission = await Notification.requestPermission();
  }
  if (permission !== 'granted') {
    if (!requestPermission && permission === 'default') return null;
    throw new Error('Notification permission was not granted. Allow notifications in this browser, then try again.');
  }

  const registration = await navigator.serviceWorker.register('/service-worker.js');
  await navigator.serviceWorker.ready;
  const existingSubscription = await registration.pushManager.getSubscription();
  if (existingSubscription) {
    await existingSubscription.unsubscribe();
  }
  const subscription = await registration.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: decodeVapidPublicKey(vapidPublicKey),
  });
  const serializedSubscription = subscription.toJSON();
  const { error } = await supabase.from('web_push_subscriptions').upsert(
    {
      user_id: userId,
      endpoint: subscription.endpoint,
      subscription: serializedSubscription,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'endpoint' }
  );
  if (error) throw error;
  return subscription.endpoint;
}

export async function registerPushNotifications(userId, { requestPermission = true } = {}) {
  if (Platform.OS === 'web') {
    return registerWebPushNotifications(userId, requestPermission);
  }
  if (!Device.isDevice) {
    throw new Error('Push notifications require a physical device.');
  }

  const projectId =
    Constants.easConfig?.projectId ||
    Constants.expoConfig?.extra?.eas?.projectId;
  if (!projectId) {
    throw new Error('Push setup is incomplete: link this app to an Expo EAS project before enabling push notifications.');
  }

  const currentPermissions = await Notifications.getPermissionsAsync();
  let status = currentPermissions.status;
  if (status !== 'granted') {
    const requestedPermissions = await Notifications.requestPermissionsAsync();
    status = requestedPermissions.status;
  }
  if (status !== 'granted') {
    throw new Error('Notification permission was not granted. Enable it in device settings to continue.');
  }

  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync('default', {
      name: 'Westcott Reserve alerts',
      importance: Notifications.AndroidImportance.HIGH,
      vibrationPattern: [0, 250, 250, 250],
      lightColor: '#7052FF',
    });
  }

  let tokenResult;
  try {
    tokenResult = await Notifications.getExpoPushTokenAsync({ projectId });
  } catch (error) {
    throw new Error(
      `Push token registration failed. Verify the EAS project and Firebase/FCM setup. ${error.message || ''}`.trim()
    );
  }
  let fcmToken = null;
  if (Platform.OS === 'android') {
    try {
      const deviceToken = await Notifications.getDevicePushTokenAsync();
      fcmToken = deviceToken.data;
    } catch (error) {
      throw new Error(
        `Firebase device-token registration failed. Verify google-services.json and Android Firebase setup. ${error.message || ''}`.trim()
      );
    }
  }
  const { error } = await supabase.from('push_tokens').upsert(
    {
      user_id: userId,
      expo_push_token: tokenResult.data,
      fcm_token: fcmToken,
      platform: Platform.OS,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'expo_push_token' }
  );
  if (error) throw error;
  return tokenResult.data;
}

export async function unregisterPushNotifications(userId) {
  if (Platform.OS === 'web') {
    if (typeof navigator === 'undefined' || !navigator.serviceWorker) return;
    const registration = await navigator.serviceWorker.getRegistration('/');
    const subscription = await registration?.pushManager.getSubscription();
    if (!subscription) return;
    const { error } = await supabase
      .from('web_push_subscriptions')
      .delete()
      .eq('user_id', userId)
      .eq('endpoint', subscription.endpoint);
    if (error) throw error;
    const unsubscribed = await subscription.unsubscribe();
    if (!unsubscribed) throw new Error('The browser subscription could not be removed.');
    return;
  }

  const { error } = await supabase
    .from('push_tokens')
    .delete()
    .eq('user_id', userId);
  if (error) throw error;
}
