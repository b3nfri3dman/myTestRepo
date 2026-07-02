import { StatusBar } from 'expo-status-bar';
import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  SafeAreaView,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';

import { loadApiKey, saveApiKey } from './src/storage';
import { summarizeTranscript } from './src/summarize';
import {
  fetchTranscript,
  formatTimestamp,
  TranscriptResult,
} from './src/youtube';

type Mode = 'link' | 'paste';
type Phase = 'idle' | 'fetching' | 'summarizing';

export default function App() {
  const [apiKey, setApiKey] = useState('');
  const [keyDraft, setKeyDraft] = useState('');
  const [settingsOpen, setSettingsOpen] = useState(false);

  const [mode, setMode] = useState<Mode>('link');
  const [url, setUrl] = useState('');
  const [pastedTitle, setPastedTitle] = useState('');
  const [pastedTranscript, setPastedTranscript] = useState('');

  const [phase, setPhase] = useState<Phase>('idle');
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<TranscriptResult | null>(null);
  const [summary, setSummary] = useState<string | null>(null);
  const [showTranscript, setShowTranscript] = useState(false);

  useEffect(() => {
    loadApiKey().then((k) => {
      if (k) {
        setApiKey(k);
        setKeyDraft(k);
      } else {
        setSettingsOpen(true);
      }
    });
  }, []);

  const busy = phase !== 'idle';

  async function handleGo() {
    setError(null);
    setSummary(null);
    setResult(null);
    setShowTranscript(false);

    if (!apiKey) {
      setSettingsOpen(true);
      return;
    }

    try {
      let transcript: TranscriptResult;
      if (mode === 'link') {
        setPhase('fetching');
        transcript = await fetchTranscript(url);
      } else {
        const text = pastedTranscript.trim();
        if (!text) {
          setError('Paste the transcript text first.');
          setPhase('idle');
          return;
        }
        transcript = {
          videoId: '',
          title: pastedTitle.trim() || 'Pasted transcript',
          channel: '',
          language: '',
          segments: [],
          fullText: text,
        };
      }
      setResult(transcript);

      setPhase('summarizing');
      const digest = await summarizeTranscript(
        apiKey,
        transcript.title,
        transcript.fullText,
      );
      setSummary(digest);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setPhase('idle');
    }
  }

  async function handleShare() {
    if (!summary || !result) return;
    await Share.share({
      message: `${result.title}\n\n${summary}`,
    });
  }

  async function handleSaveKey() {
    const key = keyDraft.trim();
    await saveApiKey(key);
    setApiKey(key);
    setSettingsOpen(false);
  }

  return (
    <SafeAreaView style={styles.root}>
      <StatusBar style="light" />
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <View style={styles.header}>
          <Text style={styles.appTitle}>▶ YT Gist</Text>
          <Pressable onPress={() => setSettingsOpen(true)} hitSlop={12}>
            <Text style={styles.settingsIcon}>⚙</Text>
          </Pressable>
        </View>

        <ScrollView
          style={styles.flex}
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
        >
          <View style={styles.modeRow}>
            <Pressable
              style={[styles.modeButton, mode === 'link' && styles.modeButtonActive]}
              onPress={() => setMode('link')}
            >
              <Text style={[styles.modeText, mode === 'link' && styles.modeTextActive]}>
                YouTube link
              </Text>
            </Pressable>
            <Pressable
              style={[styles.modeButton, mode === 'paste' && styles.modeButtonActive]}
              onPress={() => setMode('paste')}
            >
              <Text style={[styles.modeText, mode === 'paste' && styles.modeTextActive]}>
                Paste transcript
              </Text>
            </Pressable>
          </View>

          {mode === 'link' ? (
            <TextInput
              style={styles.input}
              placeholder="https://youtube.com/watch?v=…"
              placeholderTextColor="#5a5a68"
              value={url}
              onChangeText={setUrl}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="url"
              editable={!busy}
            />
          ) : (
            <>
              <TextInput
                style={styles.input}
                placeholder="Video title (optional)"
                placeholderTextColor="#5a5a68"
                value={pastedTitle}
                onChangeText={setPastedTitle}
                editable={!busy}
              />
              <TextInput
                style={[styles.input, styles.multiline]}
                placeholder="Paste the transcript text here — e.g. copied from YouTube's own transcript panel while you watch."
                placeholderTextColor="#5a5a68"
                value={pastedTranscript}
                onChangeText={setPastedTranscript}
                multiline
                editable={!busy}
              />
            </>
          )}

          <Pressable
            style={[styles.goButton, busy && styles.goButtonDisabled]}
            onPress={handleGo}
            disabled={busy}
          >
            {busy ? (
              <View style={styles.busyRow}>
                <ActivityIndicator color="#fff" />
                <Text style={styles.goText}>
                  {phase === 'fetching' ? '  Getting transcript…' : '  Summarizing with Claude…'}
                </Text>
              </View>
            ) : (
              <Text style={styles.goText}>Get the gist</Text>
            )}
          </Pressable>

          {error && (
            <View style={styles.errorBox}>
              <Text style={styles.errorText}>{error}</Text>
            </View>
          )}

          {result && summary && (
            <View style={styles.card}>
              <Text style={styles.videoTitle}>{result.title}</Text>
              {!!result.channel && (
                <Text style={styles.videoChannel}>{result.channel}</Text>
              )}
              <Text style={styles.summary}>{summary}</Text>

              <View style={styles.actionsRow}>
                <Pressable style={styles.secondaryButton} onPress={handleShare}>
                  <Text style={styles.secondaryText}>Share digest</Text>
                </Pressable>
                {result.segments.length > 0 && (
                  <Pressable
                    style={styles.secondaryButton}
                    onPress={() => setShowTranscript((v) => !v)}
                  >
                    <Text style={styles.secondaryText}>
                      {showTranscript ? 'Hide transcript' : 'Full transcript'}
                    </Text>
                  </Pressable>
                )}
              </View>
            </View>
          )}

          {result && showTranscript && (
            <View style={styles.card}>
              <Text style={styles.transcriptHeader}>
                Full transcript ({result.segments.length} segments
                {result.language ? `, ${result.language}` : ''})
              </Text>
              {result.segments.map((seg, i) => (
                <View key={i} style={styles.segmentRow}>
                  <Text style={styles.timestamp}>{formatTimestamp(seg.start)}</Text>
                  <Text style={styles.segmentText}>{seg.text}</Text>
                </View>
              ))}
            </View>
          )}
        </ScrollView>
      </KeyboardAvoidingView>

      <Modal visible={settingsOpen} animationType="slide" transparent>
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>Settings</Text>
            <Text style={styles.modalLabel}>Anthropic API key</Text>
            <Text style={styles.modalHint}>
              Summaries are generated by Claude using your own API key. Create
              one at console.anthropic.com — it is stored only on this device.
            </Text>
            <TextInput
              style={styles.input}
              placeholder="sk-ant-…"
              placeholderTextColor="#5a5a68"
              value={keyDraft}
              onChangeText={setKeyDraft}
              autoCapitalize="none"
              autoCorrect={false}
              secureTextEntry
            />
            <View style={styles.actionsRow}>
              <Pressable style={styles.goButton} onPress={handleSaveKey}>
                <Text style={styles.goText}>Save</Text>
              </Pressable>
              {!!apiKey && (
                <Pressable
                  style={styles.secondaryButton}
                  onPress={() => {
                    setKeyDraft(apiKey);
                    setSettingsOpen(false);
                  }}
                >
                  <Text style={styles.secondaryText}>Cancel</Text>
                </Pressable>
              )}
            </View>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#0f0f14' },
  flex: { flex: 1 },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingTop: Platform.OS === 'android' ? 40 : 8,
    paddingBottom: 12,
  },
  appTitle: { color: '#f2f2f7', fontSize: 22, fontWeight: '700' },
  settingsIcon: { color: '#9a9aa8', fontSize: 22 },
  scrollContent: { paddingHorizontal: 20, paddingBottom: 40 },
  modeRow: { flexDirection: 'row', gap: 8, marginBottom: 12 },
  modeButton: {
    paddingVertical: 8,
    paddingHorizontal: 14,
    borderRadius: 20,
    backgroundColor: '#1c1c26',
  },
  modeButtonActive: { backgroundColor: '#c2402a' },
  modeText: { color: '#9a9aa8', fontSize: 14, fontWeight: '600' },
  modeTextActive: { color: '#fff' },
  input: {
    backgroundColor: '#1c1c26',
    color: '#f2f2f7',
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 15,
    marginBottom: 10,
  },
  multiline: { minHeight: 140, textAlignVertical: 'top' },
  goButton: {
    backgroundColor: '#c2402a',
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: 'center',
    marginTop: 2,
  },
  goButtonDisabled: { opacity: 0.7 },
  busyRow: { flexDirection: 'row', alignItems: 'center' },
  goText: { color: '#fff', fontSize: 16, fontWeight: '700' },
  errorBox: {
    backgroundColor: '#3a1a1a',
    borderRadius: 12,
    padding: 14,
    marginTop: 14,
  },
  errorText: { color: '#ff9c9c', fontSize: 14, lineHeight: 20 },
  card: {
    backgroundColor: '#1c1c26',
    borderRadius: 16,
    padding: 16,
    marginTop: 16,
  },
  videoTitle: { color: '#f2f2f7', fontSize: 17, fontWeight: '700' },
  videoChannel: { color: '#9a9aa8', fontSize: 13, marginTop: 2 },
  summary: { color: '#d8d8e2', fontSize: 15, lineHeight: 23, marginTop: 12 },
  actionsRow: { flexDirection: 'row', gap: 10, marginTop: 16 },
  secondaryButton: {
    backgroundColor: '#2a2a38',
    borderRadius: 12,
    paddingVertical: 12,
    paddingHorizontal: 16,
    alignItems: 'center',
  },
  secondaryText: { color: '#d8d8e2', fontSize: 14, fontWeight: '600' },
  transcriptHeader: {
    color: '#9a9aa8',
    fontSize: 13,
    fontWeight: '600',
    marginBottom: 10,
    textTransform: 'uppercase',
  },
  segmentRow: { flexDirection: 'row', marginBottom: 8 },
  timestamp: {
    color: '#c2402a',
    fontSize: 13,
    fontVariant: ['tabular-nums'],
    width: 56,
    fontWeight: '600',
  },
  segmentText: { color: '#d8d8e2', fontSize: 14, lineHeight: 20, flex: 1 },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.6)',
    justifyContent: 'flex-end',
  },
  modalCard: {
    backgroundColor: '#16161e',
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    padding: 20,
    paddingBottom: 40,
  },
  modalTitle: { color: '#f2f2f7', fontSize: 20, fontWeight: '700', marginBottom: 12 },
  modalLabel: { color: '#d8d8e2', fontSize: 15, fontWeight: '600', marginBottom: 4 },
  modalHint: { color: '#9a9aa8', fontSize: 13, lineHeight: 18, marginBottom: 10 },
});
