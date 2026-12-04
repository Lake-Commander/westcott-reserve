import React, { useEffect, useState, useRef, useMemo } from 'react';
import { 
  View, 
  Text, 
  StyleSheet, 
  TextInput, 
  TouchableOpacity, 
  ScrollView, 
  Alert, 
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Keyboard,
  Image,
  Linking,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as DocumentPicker from 'expo-document-picker';
import * as ImagePicker from 'expo-image-picker';
import ScreenWrapper from '../components/ScreenWrapper';
import { useAppTheme } from '../hooks/useAppTheme';
import { supabase } from '../services/supabaseClient';
import { sendPushEvent } from '../services/pushNotificationService';
import { uploadSupportAttachments } from '../services/supportAttachmentService';

const LiveSupportChatScreen = ({ navigation }) => {
  const { theme } = useAppTheme();
  
  // View State: 'history' | 'chat'
  const [view, setView] = useState('history');
  
  // Data State
  const [historyList, setHistoryList] = useState([]);
  const [session, setSession] = useState(null);
  const [messages, setMessages] = useState([]);
  const [draft, setDraft] = useState('');
  const [loading, setLoading] = useState(true);
  const [attachmentAssets, setAttachmentAssets] = useState([]);
  const [sendingMessage, setSendingMessage] = useState(false);

  const scrollViewRef = useRef();

  useEffect(() => {
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillChangeFrame' : 'keyboardDidShow';

    const showSubscription = Keyboard.addListener(showEvent, (event) => {
      setTimeout(() => scrollViewRef.current?.scrollToEnd({ animated: true }), 50);
    });

    return () => {
      showSubscription.remove();
    };
  }, []);

  const statusLabel = useMemo(() => {
    if (!session) return 'Connecting...';
    if (session.status === 'closed') return 'Closed by support';
    return 'Live Support';
  }, [session]);

  // 1. Load History (Runs when view is 'history')
  useEffect(() => {
    if (view === 'history') {
      const loadHistory = async () => {
        setLoading(true);
        try {
          const { data: authData } = await supabase.auth.getUser();
          const userId = authData.user?.id;
          if (!userId) return;

          // Fetch all sessions for this user
          const { data: sessions, error: sessionError } = await supabase
            .from('support_chat_sessions')
            .select('*')
            .eq('user_id', userId)
            .order('created_at', { ascending: false });

          if (sessionError) throw sessionError;

          if (sessions && sessions.length > 0) {
            const sessionIds = sessions.map(s => s.id);
            
            // Fetch all messages for these sessions to find the first message (title).
            // The fallback keeps history working while the attachment column migration
            // is pending in an existing Supabase project.
            let allMessages = null;
            let historyMessagesError = null;

            const attachmentResult = await supabase
              .from('support_chat_messages')
              .select('session_id, message, attachments, created_at')
              .in('session_id', sessionIds)
              .order('created_at', { ascending: true });

            allMessages = attachmentResult.data;
            historyMessagesError = attachmentResult.error;

            if (historyMessagesError?.message?.includes('attachments')) {
              const textOnlyResult = await supabase
                .from('support_chat_messages')
                .select('session_id, message, created_at')
                .in('session_id', sessionIds)
                .order('created_at', { ascending: true });
              allMessages = textOnlyResult.data;
              historyMessagesError = textOnlyResult.error;
            }

            if (historyMessagesError) throw historyMessagesError;

            // Map the first message to each session
            const historyWithTitles = sessions.map(s => {
              const sMsgs = allMessages?.filter(m => m.session_id === s.id) || [];
              const firstMsg = sMsgs.length > 0
                ? (sMsgs[0].message || (sMsgs[0].attachments?.length ? 'Attachment' : 'New conversation'))
                : 'New conversation';
              return { ...s, firstMessage: firstMsg };
            });

            setHistoryList(historyWithTitles);
          } else {
            setHistoryList([]);
          }
        } catch (error) {
          console.warn('Unable to load chat history:', error);
          Alert.alert('Error', error?.message || 'Unable to load chat history.');
        } finally {
          setLoading(false);
        }
      };

      loadHistory();
    }
  }, [view]);

  // 2. Realtime Chat Subscription (Runs when a session is active)
  useEffect(() => {
    let channel;
    
    if (view === 'chat' && session) {
      channel = supabase.channel(`chat_${session.id}`)
        .on(
          'postgres_changes',
          { 
            event: 'INSERT', 
            schema: 'public', 
            table: 'support_chat_messages', 
            filter: `session_id=eq.${session.id}` 
          },
          (payload) => {
            setMessages((current) => [...current, payload.new]);
            setTimeout(() => scrollViewRef.current?.scrollToEnd({ animated: true }), 100);
          }
        )
        .on(
          'postgres_changes',
          {
            event: 'UPDATE',
            schema: 'public',
            table: 'support_chat_sessions',
            filter: `id=eq.${session.id}`,
          },
          (payload) => {
            setSession((current) => (current ? { ...current, ...payload.new } : current));
          }
        )
        .subscribe();
    }

    return () => {
      if (channel) supabase.removeChannel(channel);
    };
  }, [view, session]);

  // 3. Actions
  const addAttachments = (assets) => {
    const availableSlots = 5 - attachmentAssets.length;
    if (assets.length > availableSlots) {
      Alert.alert('Attachment limit', 'Add up to 5 attachments per message.');
    }
    setAttachmentAssets((current) => [...current, ...assets.slice(0, availableSlots)]);
  };

  const chooseImages = async () => {
    const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!permission.granted) {
      Alert.alert('Permission required', 'Allow photo access to attach an image.');
      return;
    }
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      allowsMultipleSelection: true,
      selectionLimit: 5,
      quality: 0.9,
    });
    if (!result.canceled) {
      addAttachments((result.assets || []).map((asset) => ({
        ...asset,
        name: asset.fileName || 'Image',
      })));
    }
  };

  const chooseFiles = async () => {
    const result = await DocumentPicker.getDocumentAsync({
      type: ['application/pdf', 'text/plain', 'text/csv', 'application/msword', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
      multiple: true,
      copyToCacheDirectory: true,
    });
    if (!result.canceled) addAttachments(result.assets || []);
  };

  const openChat = async (selectedSession) => {
    setSession(selectedSession);
    setView('chat');
    setLoading(true);
    setDraft('');
    
    try {
      const { data: chatHistory, error } = await supabase
        .from('support_chat_messages')
        .select('*')
        .eq('session_id', selectedSession.id)
        .order('created_at', { ascending: true });
        
      if (error) throw error;
      setMessages(chatHistory || []);
    } catch (error) {
      Alert.alert('Error', 'Unable to load messages.');
    } finally {
      setLoading(false);
      setTimeout(() => scrollViewRef.current?.scrollToEnd({ animated: false }), 100);
    }
  };

  const startNewChat = async () => {
    setLoading(true);
    try {
      const { data: authData } = await supabase.auth.getUser();
      const { data: newSession, error } = await supabase
        .from('support_chat_sessions')
        .insert({ user_id: authData.user.id, status: 'open' })
        .select()
        .single();
        
      if (error) throw error;
      if (newSession) openChat(newSession);
    } catch (error) {
      Alert.alert('Error', 'Unable to start a new chat.');
      setLoading(false);
    }
  };

  const sendMessage = async () => {
    const value = draft.trim();
    if ((!value && attachmentAssets.length === 0) || !session || session.status === 'closed') return;
    setSendingMessage(true);
    
    try {
      const { data: authData } = await supabase.auth.getUser();
      const attachments = await uploadSupportAttachments(attachmentAssets);
      const { data: sentMessage, error } = await supabase.from('support_chat_messages').insert({
        session_id: session.id,
        sender_id: authData.user.id,
        sender_role: 'user',
        message: value,
        attachments,
      }).select('id').single();
      
      if (error) throw error;
      try {
        await sendPushEvent({
          type: 'support_message',
          sessionId: session.id,
          messageId: sentMessage.id,
        });
      } catch (pushError) {
        console.warn('Support message sent but admin push delivery failed:', pushError.message);
      }
      setDraft('');
      setAttachmentAssets([]);
    } catch (error) {
      Alert.alert('Error', 'Message failed to send. Please try again.');
    } finally {
      setSendingMessage(false);
    }
  };

  const closeChat = async () => {
    if (!session) return;
    try {
      const { error } = await supabase.from('support_chat_sessions').update({ status: 'closed' }).eq('id', session.id);
      if (error) throw error;
      setSession({ ...session, status: 'closed' });
      Alert.alert('Support status', 'This chat has been closed.');
    } catch (error) {
      Alert.alert('Error', 'Unable to close chat.');
    }
  };

  // --- RENDER HISTORY LIST ---
  if (view === 'history') {
    return (
      <ScreenWrapper edges={['top', 'bottom', 'left', 'right']}>
        <View style={styles.topBar}>
          <TouchableOpacity style={[styles.backCircle, { backgroundColor: theme.cardBg, borderColor: theme.cardBorder }]} onPress={() => navigation.goBack()}>
            <Ionicons name="arrow-back" size={20} color={theme.textPrimary} />
          </TouchableOpacity>
          <View style={styles.headerMeta}>
            <Text style={[styles.title, { color: theme.textPrimary }]}>Support History</Text>
          </View>
          <TouchableOpacity style={[styles.newChatBtn, { backgroundColor: theme.accent }]} onPress={startNewChat}>
            <Ionicons name="add" size={18} color="#FFFFFF" />
            <Text style={styles.newChatBtnText}>New Chat</Text>
          </TouchableOpacity>
        </View>

        {loading ? (
          <View style={styles.centerContainer}><ActivityIndicator size="large" color={theme.accent} /></View>
        ) : (
          <ScrollView style={styles.historyList} contentContainerStyle={styles.historyContent}>
            {historyList.length === 0 ? (
              <View style={styles.emptyState}>
                <Ionicons name="chatbubbles-outline" size={48} color={theme.textMuted} />
                <Text style={[styles.emptyText, { color: theme.textSecondary }]}>No support chats yet.</Text>
              </View>
            ) : (
              historyList.map((item) => (
                <TouchableOpacity 
                  key={item.id} 
                  style={[styles.historyCard, { backgroundColor: theme.cardBg, borderColor: theme.cardBorder }]}
                  onPress={() => openChat(item)}
                >
                  <View style={styles.historyCardHeader}>
                    <Text 
                      style={[styles.historyStatus, { color: item.status === 'closed' ? '#EF4444' : '#10B981' }]}
                    >
                      {item.status.toUpperCase()}
                    </Text>
                    <Text style={[styles.historyDate, { color: theme.textMuted }]}>
                      {new Date(item.created_at).toLocaleDateString()}
                    </Text>
                  </View>
                  <Text style={[styles.historyTitle, { color: theme.textPrimary }]} numberOfLines={2}>
                    {item.firstMessage}
                  </Text>
                </TouchableOpacity>
              ))
            )}
          </ScrollView>
        )}
      </ScreenWrapper>
    );
  }

  // --- RENDER ACTIVE CHAT ---
  return (
    <ScreenWrapper edges={['top', 'bottom', 'left', 'right']}>
      <KeyboardAvoidingView
        style={styles.container}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        keyboardVerticalOffset={Platform.OS === 'ios' ? 8 : 24}
      >
        <View style={styles.topBar}>
          <TouchableOpacity style={[styles.backCircle, { backgroundColor: theme.cardBg, borderColor: theme.cardBorder }]} onPress={() => setView('history')}>
            <Ionicons name="arrow-back" size={20} color={theme.textPrimary} />
          </TouchableOpacity>
          <View style={styles.headerMeta}>
            <Text style={[styles.title, { color: theme.textPrimary }]}>Support chat</Text>
            <Text style={[styles.meta, { color: theme.textSecondary }]}>{statusLabel}</Text>
          </View>
        </View>

        <View style={[styles.statusBar, { backgroundColor: theme.cardBg, borderColor: theme.cardBorder }]}> 
          <TouchableOpacity style={styles.statusItem} onPress={() => closeChat()} disabled={session?.status === 'closed' || loading}>
            <Text style={[styles.statusText, { color: session?.status === 'closed' ? '#EF4444' : theme.textSecondary }]}>
              {session?.status === 'closed' ? 'Closed' : 'Close Chat'}
            </Text>
          </TouchableOpacity>
        </View>

        {loading ? (
          <View style={styles.centerContainer}><ActivityIndicator size="large" color={theme.accent} /></View>
        ) : (
          <ScrollView
            style={styles.chat}
            contentContainerStyle={[styles.chatContent, { paddingBottom: 24 }]}
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            ref={scrollViewRef}
            onContentSizeChange={() => scrollViewRef.current?.scrollToEnd({ animated: true })}
          >
            {messages.map((msg) => (
              <View key={msg.id} style={[styles.messageRow, msg.sender_role === 'user' && styles.userRow]}>
                <View style={[styles.bubble, { backgroundColor: msg.sender_role === 'user' ? theme.accent : theme.cardBg, borderColor: theme.cardBorder }]}>
                  {!!msg.message && <Text style={[styles.messageText, { color: msg.sender_role === 'user' ? '#FFFFFF' : theme.textPrimary }]}>{msg.message}</Text>}
                  {(msg.attachments || []).map((attachment, index) => (
                    <TouchableOpacity
                      key={`${attachment.url}-${index}`}
                      style={styles.messageAttachment}
                      onPress={() => Linking.openURL(attachment.url).catch(() => Alert.alert('Unable to open attachment'))}
                    >
                      {attachment.mimeType?.startsWith('image/') ? (
                        <Image source={{ uri: attachment.url }} style={styles.messageImage} resizeMode="cover" />
                      ) : (
                        <View style={styles.fileAttachment}>
                          <Ionicons name="document-outline" size={18} color={msg.sender_role === 'user' ? '#FFFFFF' : theme.accent} />
                          <Text numberOfLines={1} style={{ color: msg.sender_role === 'user' ? '#FFFFFF' : theme.textPrimary, flexShrink: 1 }}>{attachment.name}</Text>
                        </View>
                      )}
                    </TouchableOpacity>
                  ))}
                  <Text style={[styles.timeText, { color: msg.sender_role === 'user' ? 'rgba(255,255,255,0.82)' : theme.textMuted }]}>
                    {new Date(msg.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                  </Text>
                </View>
              </View>
            ))}
            {messages.length === 0 && (
               <Text style={[styles.emptyChatText, { color: theme.textMuted }]}>Send a message to start chatting.</Text>
            )}
          </ScrollView>
        )}

        {attachmentAssets.length > 0 && (
          <ScrollView horizontal style={styles.pendingAttachments} contentContainerStyle={styles.pendingAttachmentsContent} keyboardShouldPersistTaps="handled">
            {attachmentAssets.map((asset, index) => (
              <View key={`${asset.uri}-${index}`} style={[styles.pendingAttachment, { borderColor: theme.cardBorder, backgroundColor: theme.cardBg }]}>
                <Text numberOfLines={1} style={[styles.pendingAttachmentName, { color: theme.textSecondary }]}>{asset.name || asset.fileName || 'Attachment'}</Text>
                <TouchableOpacity accessibilityLabel="Remove attachment" onPress={() => setAttachmentAssets((items) => items.filter((_, itemIndex) => itemIndex !== index))} disabled={sendingMessage}>
                  <Ionicons name="close-circle" size={18} color={theme.textMuted} />
                </TouchableOpacity>
              </View>
            ))}
          </ScrollView>
        )}
        <View
          style={[
            styles.inputBar,
            {
              backgroundColor: theme.cardBg,
              borderColor: theme.cardBorder,
            },
          ]}
        >
          <TouchableOpacity style={styles.attachBtn} onPress={chooseImages} disabled={session?.status === 'closed' || loading || sendingMessage || attachmentAssets.length >= 5}>
            <Ionicons name="image-outline" size={21} color={theme.textSecondary} />
          </TouchableOpacity>
          <TouchableOpacity
            accessibilityRole="button"
            accessibilityLabel="Attach document"
            style={[styles.fileAttachBtn, { borderColor: theme.cardBorder }]}
            onPress={chooseFiles}
            disabled={session?.status === 'closed' || loading || sendingMessage || attachmentAssets.length >= 5}
          >
            <Ionicons name="document-outline" size={18} color={theme.textSecondary} />
            <Text style={[styles.fileAttachText, { color: theme.textSecondary }]}>File</Text>
          </TouchableOpacity>
          <TextInput
            value={draft}
            onChangeText={setDraft}
            placeholder={session?.status === 'closed' ? "Chat is closed" : "Type your message..."}
            placeholderTextColor={theme.textMuted}
            style={[styles.input, { color: theme.textPrimary }]}
            multiline
            editable={session?.status !== 'closed' && !loading && !sendingMessage}
            onFocus={() => setTimeout(() => scrollViewRef.current?.scrollToEnd({ animated: true }), 100)}
          />
          <TouchableOpacity 
            style={[styles.sendBtn, { backgroundColor: (!draft.trim() && attachmentAssets.length === 0 || session?.status === 'closed' || sendingMessage) ? theme.cardBorder : theme.accent }]}
            onPress={sendMessage}
            disabled={(!draft.trim() && attachmentAssets.length === 0) || session?.status === 'closed' || loading || sendingMessage}
          >
            <Ionicons name="send" size={16} color="#FFFFFF" />
          </TouchableOpacity>
        </View>
      </KeyboardAvoidingView>
    </ScreenWrapper>
  );
};

export default LiveSupportChatScreen;

const styles = StyleSheet.create({
  container: { flex: 1 },
  centerContainer: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  
  // Header
  topBar: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 10 },
  backCircle: { width: 40, height: 40, borderRadius: 20, justifyContent: 'center', alignItems: 'center', borderWidth: 1 },
  headerMeta: { flex: 1 },
  title: { fontSize: 20, fontWeight: '800' },
  meta: { fontSize: 12, marginTop: 2 },
  
  // History View Styles
  newChatBtn: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, paddingVertical: 8, borderRadius: 10, gap: 4 },
  newChatBtnText: { color: '#FFFFFF', fontSize: 13, fontWeight: '700' },
  historyList: { flex: 1 },
  historyContent: { padding: 16, gap: 12 },
  historyCard: { padding: 16, borderRadius: 14, borderWidth: 1 },
  historyCardHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 },
  historyStatus: { fontSize: 11, fontWeight: '800', letterSpacing: 0.5 },
  historyDate: { fontSize: 11 },
  historyTitle: { fontSize: 15, fontWeight: '600', lineHeight: 22 },
  emptyState: { alignItems: 'center', justifyContent: 'center', marginTop: 80, gap: 12 },
  emptyText: { fontSize: 15, fontWeight: '500' },
  emptyChatText: { textAlign: 'center', marginTop: 20, fontSize: 13 },

  // Chat View Styles
  statusBar: { marginHorizontal: 16, borderRadius: 14, borderWidth: 1, flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 8, paddingHorizontal: 10, marginBottom: 8 },
  statusItem: { flex: 1, alignItems: 'center' },
  statusText: { fontSize: 12, fontWeight: '700' },
  chat: { flex: 1, minHeight: 0 },
  chatContent: { padding: 16, gap: 12 },
  messageRow: { flexDirection: 'row', justifyContent: 'flex-start' },
  userRow: { justifyContent: 'flex-end' },
  bubble: { maxWidth: '80%', borderRadius: 18, borderWidth: 1, paddingHorizontal: 12, paddingVertical: 10 },
  messageText: { fontSize: 14, lineHeight: 20 },
  timeText: { fontSize: 10, marginTop: 6, alignSelf: 'flex-end' },
  messageAttachment: { marginTop: 4, maxWidth: 220 },
  messageImage: { width: 200, height: 150, borderRadius: 8 },
  fileAttachment: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  
  // Input
  pendingAttachments: { maxHeight: 44, flexGrow: 0 },
  pendingAttachmentsContent: { paddingHorizontal: 16, gap: 8, alignItems: 'center' },
  pendingAttachment: { flexDirection: 'row', alignItems: 'center', gap: 6, maxWidth: 180, borderWidth: 1, borderRadius: 8, paddingVertical: 5, paddingHorizontal: 8 },
  pendingAttachmentName: { fontSize: 12, flexShrink: 1 },
  inputBar: { flexDirection: 'row', alignItems: 'flex-end', borderTopWidth: 1, paddingHorizontal: 12, paddingVertical: 12, gap: 6 },
  attachBtn: { width: 30, height: 42, justifyContent: 'center', alignItems: 'center', marginBottom: 2 },
  fileAttachBtn: { width: 58, height: 42, borderRadius: 12, borderWidth: 1, justifyContent: 'center', alignItems: 'center', marginBottom: 2 },
  fileAttachText: { fontSize: 10, fontWeight: '700', marginTop: 1 },
  input: { flex: 1, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10, maxHeight: 120, borderWidth: 1 },
  sendBtn: { width: 42, height: 42, borderRadius: 21, justifyContent: 'center', alignItems: 'center', marginBottom: 2 },
});