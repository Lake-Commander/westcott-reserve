const { cert, getApps, initializeApp } = require('firebase-admin/app');
const { getMessaging } = require('firebase-admin/messaging');

const PAGE_SIZE = 1000;
const EXPO_BATCH_SIZE = 100;
const WEB_BATCH_SIZE = 50;

function jsonResponse(res, status, body) {
  res.status(status).setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify(body));
}

function validUuid(value) {
  return typeof value === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

function supabaseHeaders(key) {
  return { apikey: key, Authorization: `Bearer ${key}` };
}

async function fetchRows(supabaseUrl, serviceKey, resource, query) {
  const rows = [];
  for (let offset = 0; ; offset += PAGE_SIZE) {
    const response = await fetch(`${supabaseUrl}/rest/v1/${resource}?${query}`, {
      headers: {
        ...supabaseHeaders(serviceKey),
        Range: `${offset}-${offset + PAGE_SIZE - 1}`,
      },
    });
    if (!response.ok) throw new Error(`Unable to load ${resource}.`);
    const page = await response.json();
    if (!Array.isArray(page)) throw new Error(`Unexpected ${resource} response.`);
    rows.push(...page);
    if (page.length < PAGE_SIZE) return rows;
  }
}

async function getActor(supabaseUrl, anonKey, accessToken) {
  const response = await fetch(`${supabaseUrl}/auth/v1/user`, {
    headers: { apikey: anonKey, Authorization: `Bearer ${accessToken}` },
  });
  if (!response.ok) return null;
  const actor = await response.json();
  return validUuid(actor.id) ? actor : null;
}

async function isAdmin(supabaseUrl, serviceKey, actorId) {
  const admins = await fetchRows(
    supabaseUrl,
    serviceKey,
    'admin_users',
    `select=user_id&user_id=eq.${actorId}&limit=1`
  );
  return admins.some((admin) => admin.user_id === actorId);
}

function userFilter(userIds) {
  if (!userIds) return '';
  return `&user_id=in.(${userIds.join(',')})`;
}

function getFirebaseMessaging() {
  const encodedCredentials = process.env.FIREBASE_SERVICE_ACCOUNT_BASE64;
  if (!encodedCredentials) return null;

  const credentials = JSON.parse(Buffer.from(encodedCredentials, 'base64').toString('utf8'));
  if (!credentials.project_id || !credentials.client_email || !credentials.private_key) {
    throw new Error('FIREBASE_SERVICE_ACCOUNT_BASE64 must contain a Firebase service-account JSON file.');
  }
  const app = getApps().find((item) => item.name === 'push-delivery') || initializeApp({
    credential: cert(credentials),
    projectId: credentials.project_id,
  }, 'push-delivery');
  return getMessaging(app);
}

function supportedPushEndpoint(endpoint) {
  try {
    const url = new URL(endpoint);
    const supportedHosts = [
      'fcm.googleapis.com',
      'android.googleapis.com',
      'push.services.mozilla.com',
      'updates.push.services.mozilla.com',
      'web.push.apple.com',
    ];
    return url.protocol === 'https:' &&
      url.port === '' &&
      !url.username &&
      !url.password &&
      (supportedHosts.includes(url.hostname.toLowerCase()) ||
        url.hostname.toLowerCase() === 'notify.windows.com' ||
        url.hostname.toLowerCase().endsWith('.notify.windows.com') ||
        url.hostname.toLowerCase().endsWith('.push.microsoft.com') ||
        url.hostname.toLowerCase().endsWith('.push.apple.com'));
  } catch {
    return false;
  }
}

async function deleteExpiredSubscription(supabaseUrl, serviceKey, endpoint) {
  const query = new URLSearchParams({ endpoint: `eq.${endpoint}` });
  const response = await fetch(
    `${supabaseUrl}/rest/v1/web_push_subscriptions?${query}`,
    {
      method: 'DELETE',
      headers: supabaseHeaders(serviceKey),
    }
  );
  if (!response.ok) throw new Error('Unable to remove an expired browser subscription.');
}

async function deleteInvalidFcmTokens(supabaseUrl, serviceKey, tokens) {
  if (!tokens.length) return;
  const query = new URLSearchParams({ fcm_token: `in.(${tokens.join(',')})` });
  const response = await fetch(`${supabaseUrl}/rest/v1/push_tokens?${query}`, {
    method: 'PATCH',
    headers: {
      ...supabaseHeaders(serviceKey),
      'Content-Type': 'application/json',
      Prefer: 'return=minimal',
    },
    body: JSON.stringify({ fcm_token: null }),
  });
  if (!response.ok) throw new Error('Unable to remove expired Firebase device tokens.');
}

async function deliverNotifications({
  supabaseUrl,
  serviceKey,
  recipientUserIds,
  title,
  message,
  url = '/?open=app',
}) {
  if (recipientUserIds?.length === 0) {
    return { sent: 0, failed: 0, errors: [] };
  }

  const filter = userFilter(recipientUserIds);
  const [pushTokens, webSubscriptions, enabledRows, suspendedRows] = await Promise.all([
    fetchRows(supabaseUrl, serviceKey, 'push_tokens', `select=user_id,expo_push_token,fcm_token,platform${filter}`),
    fetchRows(supabaseUrl, serviceKey, 'web_push_subscriptions', `select=user_id,endpoint,subscription${filter}`),
    fetchRows(
      supabaseUrl,
      serviceKey,
      'app_user_settings',
      `select=user_id&push_notifications_enabled=eq.true${filter}`
    ),
    fetchRows(supabaseUrl, serviceKey, 'account_suspensions', 'select=user_id'),
  ]);
  const enabledUsers = new Set(enabledRows.map((row) => row.user_id));
  const suspendedUsers = new Set(suspendedRows.map((row) => row.user_id));
  const eligible = (row) => enabledUsers.has(row.user_id) && !suspendedUsers.has(row.user_id);
  let firebaseMessaging = null;
  let firebaseInitializationError = null;
  try {
    firebaseMessaging = getFirebaseMessaging();
  } catch (error) {
    firebaseInitializationError = error.message || 'Firebase push initialization failed.';
  }
  const fcmTokens = firebaseMessaging ? [...new Set(
    pushTokens
      .filter((row) => eligible(row) && row.platform === 'android')
      .map((row) => row.fcm_token)
      .filter((token) => typeof token === 'string' && token.length > 0)
  )] : [];
  const fcmTokenSet = new Set(fcmTokens);
  const tokens = [...new Set(
    pushTokens
      .filter(eligible)
      .map((row) => row.expo_push_token)
      .filter((token) => typeof token === 'string' && token.startsWith('ExponentPushToken['))
      .filter((token) => !firebaseMessaging || !pushTokens.some(
        (row) => row.expo_push_token === token && row.platform === 'android' && fcmTokenSet.has(row.fcm_token)
      ))
  )];
  const subscriptions = webSubscriptions.filter(
    (row) => eligible(row) &&
      row.subscription &&
      typeof row.subscription.endpoint === 'string' &&
      row.subscription.endpoint === row.endpoint &&
      supportedPushEndpoint(row.endpoint)
  );
  const result = {
    sent: 0,
    failed: 0,
    errors: [],
    browserSubscriptions: subscriptions.length,
  };
  const recordError = (error, count = 1) => {
    result.failed += count;
    if (result.errors.length < 5) result.errors.push(error);
  };

  if (firebaseInitializationError && fcmTokens.length) {
    recordError(firebaseInitializationError, fcmTokens.length);
  }

  if (firebaseMessaging && fcmTokens.length) {
    for (let offset = 0; offset < fcmTokens.length; offset += 500) {
      const batch = fcmTokens.slice(offset, offset + 500);
      try {
        const response = await firebaseMessaging.sendEachForMulticast({
          tokens: batch,
          notification: { title, body: message.slice(0, 500) },
          data: { screen: url === '/admin' ? 'admin' : 'notifications' },
          android: {
            priority: 'high',
            notification: { channelId: 'default', sound: 'default' },
          },
        });
        const invalidTokens = [];
        response.responses.forEach((item, index) => {
          if (item.success) {
            result.sent += 1;
          } else if (
            item.error?.code === 'messaging/registration-token-not-registered' ||
            item.error?.code === 'messaging/invalid-registration-token'
          ) {
            invalidTokens.push(batch[index]);
          } else {
            recordError(item.error?.message || 'Firebase rejected a push notification.');
          }
        });
        if (invalidTokens.length) {
          recordError('Firebase device token is no longer registered.', invalidTokens.length);
        }
        await deleteInvalidFcmTokens(supabaseUrl, serviceKey, invalidTokens);
      } catch (error) {
        recordError(`Firebase push request failed: ${error.message || 'unknown error'}.`, batch.length);
      }
    }
  }

  for (let offset = 0; offset < tokens.length; offset += EXPO_BATCH_SIZE) {
    const messages = tokens.slice(offset, offset + EXPO_BATCH_SIZE).map((to) => ({
      to,
      title,
      body: message.slice(0, 500),
      sound: 'default',
      channelId: 'default',
      priority: 'high',
      ttl: 86400,
      data: { screen: url === '/admin' ? 'admin' : 'notifications' },
    }));
    try {
      const response = await fetch('https://exp.host/--/api/v2/push/send', {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Accept-Encoding': 'gzip, deflate',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(messages),
      });
      if (!response.ok) {
        recordError(`Expo push service returned HTTP ${response.status}.`, messages.length);
        continue;
      }
      const data = (await response.json()).data;
      if (!Array.isArray(data) || data.length !== messages.length) {
        recordError('Expo push service did not confirm every notification request.', messages.length);
        continue;
      }
      for (const ticket of data) {
        if (ticket.status === 'ok') {
          result.sent += 1;
        } else {
          recordError(ticket.message || 'Expo push service rejected a notification.');
        }
      }
    } catch (error) {
      recordError(`Expo push request failed: ${error.message || 'network error'}.`, messages.length);
    }
  }

  if (subscriptions.length) {
    const vapidPublicKey =
      process.env.WEB_PUSH_VAPID_PUBLIC_KEY ||
      process.env.EXPO_PUBLIC_WEB_PUSH_VAPID_PUBLIC_KEY;
    const vapidPrivateKey = process.env.WEB_PUSH_VAPID_PRIVATE_KEY;
    const contactEmail = process.env.WEB_PUSH_CONTACT_EMAIL;
    if (!vapidPublicKey || !vapidPrivateKey || !contactEmail) {
      recordError('Browser push is not configured on the server (VAPID keys and contact email are required).', subscriptions.length);
    } else {
      let webPush;
      try {
        webPush = await import('web-push');
      } catch (error) {
        recordError(`Browser push module could not load: ${error.message || 'unknown error'}.`, subscriptions.length);
        webPush = null;
      }
      if (webPush) {
        webPush.setVapidDetails(`mailto:${contactEmail}`, vapidPublicKey, vapidPrivateKey);
        for (let offset = 0; offset < subscriptions.length; offset += WEB_BATCH_SIZE) {
        const batch = subscriptions.slice(offset, offset + WEB_BATCH_SIZE);
        const outcomes = await Promise.all(batch.map(async (row) => {
          try {
            await webPush.sendNotification(row.subscription, JSON.stringify({
              title,
              body: message.slice(0, 500),
              data: { url },
            }));
            return { sent: true };
          } catch (error) {
            if (error.statusCode === 404 || error.statusCode === 410) {
              await deleteExpiredSubscription(supabaseUrl, serviceKey, row.endpoint);
              return { expired: true };
            }
            return { error: `Browser push delivery failed with HTTP ${error.statusCode || 'unknown'}.` };
          }
        }));
          for (const outcome of outcomes) {
            if (outcome.sent) result.sent += 1;
            else if (outcome.error) recordError(outcome.error);
          }
        }
      }
    }
  }
  return result;
}

async function readNotification(supabaseUrl, serviceKey, notificationId) {
  const rows = await fetchRows(
    supabaseUrl,
    serviceKey,
    'admin_notifications',
    `select=id,audience_user_id,title,message,created_by&id=eq.${notificationId}&limit=1`
  );
  return rows[0] || null;
}

async function readTransaction(supabaseUrl, serviceKey, transactionId) {
  const rows = await fetchRows(
    supabaseUrl,
    serviceKey,
    'transactions',
    `select=id,user_id,type,amount,counterparty,receiver_name,account_number,transfer_pair_key&id=eq.${transactionId}&limit=1`
  );
  return rows[0] || null;
}

function transactionMessage(transaction, currency) {
  const received = transaction.type === 'CREDIT';
  const recipient = transaction.receiver_name || transaction.counterparty || 'your account';
  return {
    title: received ? 'Money received' : 'Transfer recorded',
    message: `${received ? 'A deposit' : 'A transfer'} of ${currency} ${Number(transaction.amount).toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })} was recorded for ${recipient}. Open History to review the details.`,
  };
}

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return jsonResponse(res, 405, { error: 'Method not allowed.' });
  }

  const supabaseUrl = process.env.EXPO_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL;
  const anonKey =
    process.env.EXPO_PUBLIC_SUPABASE_KEY ||
    process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!supabaseUrl || !anonKey || !serviceKey) {
    return jsonResponse(res, 503, { error: 'Push delivery is not configured on the server.' });
  }

  const tokenMatch = (req.headers.authorization || '').match(/^Bearer\s+(.+)$/i);
  if (!tokenMatch) return jsonResponse(res, 401, { error: 'Sign-in is required.' });

  try {
    const actor = await getActor(supabaseUrl, anonKey, tokenMatch[1]);
    if (!actor) return jsonResponse(res, 401, { error: 'Your session is invalid. Sign in again.' });
    const payload = typeof req.body === 'string' ? JSON.parse(req.body) : req.body;
    if (!payload || typeof payload !== 'object') {
      return jsonResponse(res, 400, { error: 'A valid push request is required.' });
    }

    let deliveryGroups;
    if (payload.type === 'transfer_restriction') {
      const admin = await isAdmin(supabaseUrl, serviceKey, actor.id);
      if (!admin) return jsonResponse(res, 403, { error: 'Admin access required.' });
      if (!validUuid(payload.audienceUserId)) {
        return jsonResponse(res, 400, { error: 'A valid account is required.' });
      }
      const restrictions = await fetchRows(
        supabaseUrl,
        serviceKey,
        'account_transfer_restrictions',
        `select=user_id&user_id=eq.${payload.audienceUserId}&limit=1`
      );
      if (restrictions.length === 0) {
        return jsonResponse(res, 409, { error: 'This account does not currently have a transfer restriction.' });
      }
      deliveryGroups = [{
        recipientUserIds: [payload.audienceUserId],
        title: 'Outgoing transfers temporarily unavailable',
        message: 'Outgoing transfers on your account are currently restricted. Contact customer support for assistance.',
      }];
    } else if (payload.type === 'notification') {
      const admin = await isAdmin(supabaseUrl, serviceKey, actor.id);
      if (!admin) return jsonResponse(res, 403, { error: 'Admin access required.' });
      if (!validUuid(payload.notificationId)) {
        return jsonResponse(res, 400, { error: 'A valid notification is required.' });
      }
      const notification = await readNotification(supabaseUrl, serviceKey, payload.notificationId);
      if (!notification || notification.created_by !== actor.id) {
        return jsonResponse(res, 404, { error: 'The notification could not be found.' });
      }
      deliveryGroups = [{
        recipientUserIds: notification.audience_user_id ? [notification.audience_user_id] : null,
        title: notification.title,
        message: notification.message,
      }];
    } else if (payload.type === 'support_reply') {
      const admin = await isAdmin(supabaseUrl, serviceKey, actor.id);
      if (!admin) return jsonResponse(res, 403, { error: 'Admin access required.' });
      if (!validUuid(payload.sessionId) || !validUuid(payload.messageId)) {
        return jsonResponse(res, 400, { error: 'A valid support reply is required.' });
      }
      const [messages, sessions] = await Promise.all([
        fetchRows(
          supabaseUrl,
          serviceKey,
          'support_chat_messages',
          `select=id,session_id,sender_role,message&id=eq.${payload.messageId}&session_id=eq.${payload.sessionId}&limit=1`
        ),
        fetchRows(
          supabaseUrl,
          serviceKey,
          'support_chat_sessions',
          `select=id,user_id&id=eq.${payload.sessionId}&limit=1`
        ),
      ]);
      if (messages[0]?.sender_role !== 'admin' || !sessions[0]?.user_id) {
        return jsonResponse(res, 404, { error: 'The support reply could not be found.' });
      }
      deliveryGroups = [{
        recipientUserIds: [sessions[0].user_id],
        title: 'Support replied',
        message: messages[0].message || 'Support sent an attachment.',
      }];
    } else if (payload.type === 'customer_care_message') {
      if (!validUuid(payload.messageId)) {
        return jsonResponse(res, 400, { error: 'A valid customer-care message is required.' });
      }
      const [messages, admins] = await Promise.all([
        fetchRows(
          supabaseUrl,
          serviceKey,
          'customer_care_messages',
          `select=id,user_id,subject,message&id=eq.${payload.messageId}&user_id=eq.${actor.id}&limit=1`
        ),
        fetchRows(supabaseUrl, serviceKey, 'admin_users', 'select=user_id'),
      ]);
      if (messages.length === 0) {
        return jsonResponse(res, 404, { error: 'The customer-care message could not be found.' });
      }
      const adminUserIds = [...new Set(admins.map((admin) => admin.user_id).filter(validUuid))];
      deliveryGroups = adminUserIds.length
        ? [{
            recipientUserIds: adminUserIds,
            title: 'New customer-care message',
            message: messages[0].subject,
            url: '/admin',
          }]
        : [];
    } else if (payload.type === 'support_message') {
      if (!validUuid(payload.sessionId) || !validUuid(payload.messageId)) {
        return jsonResponse(res, 400, { error: 'A valid support message is required.' });
      }
      const [messages, sessions, admins] = await Promise.all([
        fetchRows(
          supabaseUrl,
          serviceKey,
          'support_chat_messages',
          `select=id,session_id,sender_id,sender_role,message&id=eq.${payload.messageId}&session_id=eq.${payload.sessionId}&limit=1`
        ),
        fetchRows(
          supabaseUrl,
          serviceKey,
          'support_chat_sessions',
          `select=id,user_id&id=eq.${payload.sessionId}&user_id=eq.${actor.id}&limit=1`
        ),
        fetchRows(supabaseUrl, serviceKey, 'admin_users', 'select=user_id'),
      ]);
      if (
        messages[0]?.sender_role !== 'user' ||
        messages[0]?.sender_id !== actor.id ||
        !sessions[0]?.user_id
      ) {
        return jsonResponse(res, 404, { error: 'The support message could not be found.' });
      }
      const adminUserIds = [...new Set(admins.map((admin) => admin.user_id).filter(validUuid))];
      deliveryGroups = adminUserIds.length
        ? [{
            recipientUserIds: adminUserIds,
            title: 'New live support message',
            message: messages[0].message || 'A customer sent an attachment.',
            url: '/admin',
          }]
        : [];
    } else if (payload.type === 'customer_care_reply') {
      const admin = await isAdmin(supabaseUrl, serviceKey, actor.id);
      if (!admin) return jsonResponse(res, 403, { error: 'Admin access required.' });
      if (!validUuid(payload.messageId)) {
        return jsonResponse(res, 400, { error: 'A valid customer-care reply is required.' });
      }
      const messages = await fetchRows(
        supabaseUrl,
        serviceKey,
        'customer_care_messages',
        `select=id,user_id,admin_reply&id=eq.${payload.messageId}&limit=1`
      );
      if (!messages[0]?.user_id || !messages[0]?.admin_reply) {
        return jsonResponse(res, 404, { error: 'The customer-care reply could not be found.' });
      }
      deliveryGroups = [{
        recipientUserIds: [messages[0].user_id],
        title: 'Support replied',
        message: messages[0].admin_reply,
      }];
    } else if (payload.type === 'transaction') {
      if (!validUuid(payload.transactionId)) {
        return jsonResponse(res, 400, { error: 'A valid transaction is required.' });
      }
      const transaction = await readTransaction(supabaseUrl, serviceKey, payload.transactionId);
      if (!transaction) return jsonResponse(res, 404, { error: 'The transaction could not be found.' });
      const admin = await isAdmin(supabaseUrl, serviceKey, actor.id);
      if (!admin && transaction.user_id !== actor.id) {
        return jsonResponse(res, 403, { error: 'You cannot send a notification for this transaction.' });
      }

      let relatedTransactions = [transaction];
      if (transaction.transfer_pair_key) {
        relatedTransactions = await fetchRows(
          supabaseUrl,
          serviceKey,
          'transactions',
          `select=id,user_id,type,amount,counterparty,receiver_name,account_number,transfer_pair_key&transfer_pair_key=eq.${encodeURIComponent(transaction.transfer_pair_key)}`
        );
        if (!relatedTransactions.length) relatedTransactions = [transaction];
      }
      const deliveryByUser = new Map();
      for (const related of relatedTransactions) {
        const profiles = await fetchRows(
          supabaseUrl,
          serviceKey,
          'profiles',
          `select=id,currency&id=eq.${related.user_id}&limit=1`
        );
        deliveryByUser.set(related.user_id, {
          recipientUserIds: [related.user_id],
          ...transactionMessage(related, profiles[0]?.currency || 'USD'),
        });
      }

      const creditTransactions = relatedTransactions.filter((related) => related.type === 'CREDIT');
      if (creditTransactions.length && !admin) {
        const admins = await fetchRows(
          supabaseUrl,
          serviceKey,
          'admin_users',
          'select=user_id'
        );
        const credit = creditTransactions[0];
        const adminUserIds = [...new Set(admins.map((admin) => admin.user_id).filter(validUuid))];
        if (adminUserIds.length) {
          deliveryByUser.set('__admins__', {
            recipientUserIds: adminUserIds,
            title: 'Deposit received',
            message: `A deposit of ${Number(credit.amount).toLocaleString('en-US', {
              minimumFractionDigits: 2,
              maximumFractionDigits: 2,
            })} was added to an account.`,
            url: '/admin',
          });
        }
      }

      if (transaction.type === 'DEBIT' && transaction.account_number) {
        const recipients = await fetchRows(
          supabaseUrl,
          serviceKey,
          'profiles',
          `select=id,currency&account_number=eq.${encodeURIComponent(transaction.account_number)}&limit=1`
        );
        const recipient = recipients[0];
        if (recipient && !deliveryByUser.has(recipient.id)) {
          deliveryByUser.set(recipient.id, {
            recipientUserIds: [recipient.id],
            title: 'Money received',
            message: transactionMessage(
              { ...transaction, type: 'CREDIT', receiver_name: 'your account' },
              recipient.currency || 'USD'
            ).message,
          });
        }
      }
      deliveryGroups = [...deliveryByUser.values()];
    } else {
      return jsonResponse(res, 400, { error: 'Unsupported push request.' });
    }

    const deliveries = await Promise.all(deliveryGroups.map((group) =>
      deliverNotifications({
        supabaseUrl,
        serviceKey,
        ...group,
      })
    ));
    const result = deliveries.reduce(
      (total, delivery) => ({
        sent: total.sent + delivery.sent,
        failed: total.failed + delivery.failed,
        errors: [...total.errors, ...delivery.errors].slice(0, 5),
      }),
      { sent: 0, failed: 0, errors: [] }
    );
    if (result.sent === 0 && result.failed > 0) {
      return jsonResponse(res, 502, {
        error: result.errors[0] || 'Push delivery failed.',
        ...result,
      });
    }
    return jsonResponse(res, 200, result);
  } catch (error) {
    console.error('Admin push request failed:', error.message);
    return jsonResponse(res, 502, {
      error: error.message || 'Unable to complete the push request.',
    });
  }
};
