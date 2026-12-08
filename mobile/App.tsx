import { StatusBar } from 'expo-status-bar';
import { CameraView, useCameraPermissions } from 'expo-camera';
import * as ImagePicker from 'expo-image-picker';
import * as ScreenOrientation from 'expo-screen-orientation';
import { useEffect, useRef, useState } from 'react';
import WarningScanner from './src/components/WarningScanner';
import SymptomChecker from './src/components/SymptomChecker';
import MechanicReport from './src/components/MechanicReport';
import {
  ActivityIndicator,
  Alert,
  Image,
  Modal,
  Pressable,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import {
  VehicleEvidenceProvider,
  useVehicleEvidence,
} from './src/context/VehicleEvidenceContext';

type Part = {
  name: string;
  description: string;
  x: number;
  y: number;
  width: number;
  height: number;
};

type ScanResult = {
  isEngineBay: boolean;
  summary: string;
  parts: Part[];
};

type OpenRouterResponse = {
  error?: { message?: string };
  model?: string;
  choices?: {
    finish_reason?: string;
    message?: {
      content?: string | { type?: string; text?: string }[] | null;
      refusal?: string;
    };
  }[];
};

type Photo = {
  uri: string;
  base64: string;
  width: number;
  height: number;
  mimeType: string;
};

type Tab = 'home' | 'engine' | 'warnings' | 'symptoms' | 'report';

const MODEL_ID = 'google/gemini-3.8-flash';
const OPENROUTER_URL = 'https://openrouter.ai/api/v1/chat/completions';
const FRAME_HEIGHT = 250;
const RESULT_IMAGE_HEIGHT = 340;
const PART_COLORS = ['#7DE3FF', '#FFD166', '#FF7A90', '#B8F36B', '#C5A3FF', '#FF9F5A', '#59D3B8', '#F49BD1', '#A9C8FF', '#D7E36A'];
const OPENROUTER_API_KEY = process.env.EXPO_PUBLIC_OPENROUTER_API_KEY?.trim() ?? '';

const COLORS = {
  background: '#0A1118',
  panel: '#121C24',
  border: '#26343D',
  text: '#F3F6F2',
  muted: '#96A4A8',
  green: '#B8F36B',
};

const SCAN_SCHEMA = {
  type: 'json_schema',
  json_schema: {
    name: 'engine_bay_scan',
    strict: true,
    schema: {
      type: 'object',
      properties: {
        isEngineBay: { type: 'boolean' },
        summary: { type: 'string' },
        parts: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              name: { type: 'string' },
              description: { type: 'string' },
              x: { type: 'number' },
              y: { type: 'number' },
              width: { type: 'number' },
              height: { type: 'number' },
            },
            required: ['name', 'description', 'x', 'y', 'width', 'height'],
            additionalProperties: false,
          },
        },
      },
      required: ['isEngineBay', 'summary', 'parts'],
      additionalProperties: false,
    },
  },
};

export default function App() {
  return (
    <VehicleEvidenceProvider>
      <AutoSenseApp />
    </VehicleEvidenceProvider>
  );
}

function AutoSenseApp() {
  const { setEngineEvidence } =
    useVehicleEvidence();

  const [tab, setTab] = useState<Tab>('home');
  const [photo, setPhoto] = useState<Photo | null>(null);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [cameraReady, setCameraReady] = useState(false);
  const [scanResult, setScanResult] = useState<ScanResult | null>(null);
  const [scanning, setScanning] = useState(false);
  const [fullScreenImage, setFullScreenImage] = useState(false);
  const [permission, requestPermission] = useCameraPermissions();
  const cameraRef = useRef<CameraView>(null);
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();

  useEffect(() => {
    if (!fullScreenImage) return undefined;
    void ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.LANDSCAPE);
    return () => { void ScreenOrientation.unlockAsync(); };
  }, [fullScreenImage]);

  const scanImage = async (image: Photo) => {
    if (!OPENROUTER_API_KEY) {
      Alert.alert(
        'OpenRouter key not configured',
        'Add EXPO_PUBLIC_OPENROUTER_API_KEY to mobile/.env.local, then restart Expo.',
      );
      return;
    }

    setScanning(true);
    setScanResult(null);
    try {
      const messages = [
        {
          role: 'system',
          content:
            'You label visible car engine-bay components in photos. Return only a JSON object with exactly these fields: isEngineBay (boolean), summary (string), parts (array of objects with name, description, x, y, width, height). Do not diagnose faults or claim a part is damaged. Only label clearly visible parts; omit uncertain objects and return no more than 10 parts. Coordinates are approximate values from 0 to 1000 relative to the full image (top-left origin). Keep descriptions under 12 words. If the photo is not an engine bay, set isEngineBay false, explain briefly in summary, and return no parts.',
        },
        {
          role: 'user',
          content: [
            {
              type: 'text',
              text: 'Identify clearly visible engine-bay parts in this image. Return their labels, short descriptions, and approximate image boxes.',
            },
            {
              type: 'image_url',
              image_url: { url: `data:${image.mimeType};base64,${image.base64}` },
            },
          ],
        },
      ];
      const request = (responseFormat: typeof SCAN_SCHEMA | { type: 'json_object' }) => fetch(OPENROUTER_URL, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${OPENROUTER_API_KEY}`,
          'Content-Type': 'application/json',
          'X-Title': 'AutoSense',
        },
        body: JSON.stringify({
          model: MODEL_ID,
          temperature: 0.1,
          max_completion_tokens: 2000,
          response_format: responseFormat,
          messages,
        }),
      });

      let response = await request(SCAN_SCHEMA);
      let payload = (await response.json().catch(() => ({}))) as OpenRouterResponse;
      let answer = getAnswer(payload);

      // Retry once in JSON mode if a provider returns no content for JSON Schema mode.
      if (response.status === 400 || (response.ok && !answer)) {
        response = await request({ type: 'json_object' });
        payload = (await response.json().catch(() => ({}))) as OpenRouterResponse;
        answer = getAnswer(payload);
      }
      if (!response.ok) {
        throw new Error(payload.error?.message || `OpenRouter returned ${response.status}. Check your key and account credits.`);
      }

      const finishReason = payload.choices?.[0]?.finish_reason;
      const refusal = payload.choices?.[0]?.message?.refusal;
      if (!answer) {
        const details = `Model: ${payload.model || MODEL_ID}; finish reason: ${finishReason || 'not provided'}.`;
        throw new Error(refusal || (finishReason === 'length'
          ? `The model response was cut short. Try a clearer photo with fewer visible parts. ${details}`
          : `OpenRouter returned no model text. Check your OpenRouter activity/credits, then try again. ${details}`));
      }

      const firstBrace = answer.indexOf('{');
      const lastBrace = answer.lastIndexOf('}');
      if (firstBrace < 0 || lastBrace <= firstBrace) {
        throw new Error('The model did not return part labels in the expected format. Please try scanning again.');
      }

      let parsed: ScanResult;
      try {
        parsed = JSON.parse(answer.slice(firstBrace, lastBrace + 1)) as ScanResult;
      } catch {
        throw new Error(finishReason === 'length'
          ? 'The model response was cut short. Try a clearer photo with fewer visible parts.'
          : 'The model returned an incomplete scan. Please try again with a clear engine-bay photo.');
      }
      if (!parsed || typeof parsed.isEngineBay !== 'boolean' || !Array.isArray(parsed.parts)) {
        throw new Error('The model response did not include usable part labels. Please try again.');
      }
      const parts = Array.isArray(parsed.parts) ? parsed.parts : [];
      const nextResult: ScanResult = {
        isEngineBay: Boolean(parsed.isEngineBay),
        summary: parsed.summary || 'Scan complete.',
        parts: parts.map((part) => ({
          ...part,
          x: clamp(part.x, 0, 1000),
          y: clamp(part.y, 0, 1000),
          width: clamp(part.width, 0, 1000),
          height: clamp(part.height, 0, 1000),
        })),
      };

      setScanResult(nextResult);

      setEngineEvidence({
        photo: image,
        summary: nextResult.summary,
        parts: nextResult.parts.map(
          ({ name, description }) => ({
            name,
            description,
          }),
        ),
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Could not complete the scan.';
      Alert.alert('Scan failed', message);
    } finally {
      setScanning(false);
    }
  };

  const setSelectedPhoto = (asset: ImagePicker.ImagePickerAsset) => {
    if (!asset.base64) {
      Alert.alert('Could not read photo', 'Please choose a different image and try again.');
      return;
    }
    const nextPhoto: Photo = {
      uri: asset.uri,
      base64: asset.base64,
      width: asset.width,
      height: asset.height,
      mimeType: normalizeImageMimeType(asset.mimeType),
    };
    setPhoto(nextPhoto);
    setScanResult(null);

    setEngineEvidence({
      photo: nextPhoto,
      summary: '',
      parts: [],
    });

    if (OPENROUTER_API_KEY) {
      void scanImage(nextPhoto);
    }
  };

  const choosePhoto = async () => {
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      allowsEditing: true,
      aspect: [4, 3],
      quality: 0.7,
      base64: true,
    });
    if (!result.canceled && result.assets[0]) setSelectedPhoto(result.assets[0]);
  };

  const openLiveCamera = async () => {
    if (!permission?.granted) {
      const requested = await requestPermission();
      if (!requested.granted) {
        Alert.alert('Camera permission needed', 'Allow AutoSense to use the camera to scan the engine bay.');
        return;
      }
    }
    setCameraReady(false);
    setCameraOpen(true);
  };

  const captureAndScan = async () => {
    if (!cameraRef.current || !cameraReady) return;
    try {
      const captured = await cameraRef.current.takePictureAsync({ quality: 0.7, base64: true });
      if (!captured.base64) throw new Error('The camera did not return image data. Please try again.');
      const nextPhoto: Photo = {
        uri: captured.uri,
        base64: captured.base64,
        width: captured.width,
        height: captured.height,
        mimeType: 'image/jpeg',
      };
      setPhoto(nextPhoto);
      setCameraOpen(false);
      setScanResult(null);

      setEngineEvidence({
        photo: nextPhoto,
        summary: '',
        parts: [],
      });

      await scanImage(nextPhoto);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Could not capture the photo.';
      Alert.alert('Camera error', message);
    }
  };

  const frameWidth = windowWidth - 48;
  const photoRatio = photo ? photo.width / photo.height : 4 / 3;
  const displayedWidth = Math.min(frameWidth, RESULT_IMAGE_HEIGHT * photoRatio);
  const displayedHeight = Math.min(RESULT_IMAGE_HEIGHT, frameWidth / photoRatio);
  const offsetX = (frameWidth - displayedWidth) / 2;
  const offsetY = (RESULT_IMAGE_HEIGHT - displayedHeight) / 2;
  const fullWidth = windowWidth;
  const fullStageHeight = windowHeight;
  const fullDisplayedWidth = Math.min(fullWidth, fullStageHeight * photoRatio);
  const fullDisplayedHeight = Math.min(fullStageHeight, fullWidth / photoRatio);
  const fullOffsetX = (fullWidth - fullDisplayedWidth) / 2;
  const fullOffsetY = (fullStageHeight - fullDisplayedHeight) / 2;

  return (
    <SafeAreaView style={styles.safeArea}>
      <StatusBar style="light" />
      <View style={styles.app}>
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          {tab === 'home' ? (
            <View style={styles.homeContent}>
              <View style={styles.brandRow}>
                <View style={styles.brandMark}><Text style={styles.brandMarkText}>A</Text></View>
                <Text style={styles.brand}>AutoSense</Text>
              </View>
              <View style={styles.homeHero}>
                <Text style={styles.eyebrow}>YOUR CAR, MADE CLEARER</Text>
                <Text style={styles.homeTitle}>Get to know{ '\n' }what’s under{ '\n' }the hood.</Text>
                <Text style={styles.bodyText}>Point your camera or choose a photo to see labels for visible engine-bay parts.</Text>
                <Pressable style={styles.primaryButton} onPress={() => setTab('engine')}>
                  <Text style={styles.primaryButtonText}>Open engine scanner</Text>
                  <Text style={styles.primaryButtonArrow}>→</Text>
                </Pressable>
              </View>
            </View>
          ) : tab === 'warnings' ? (
            <WarningScanner />
            ) : tab === 'symptoms' ? (
              <SymptomChecker
                onOpenReport={() => setTab('report')}
              />
            ) : tab === 'report' ? (
              <MechanicReport
                onOpenSymptoms={() => setTab('symptoms')}
              />
            ) : (
            <View>
              <Text style={styles.eyebrow}>IMAGE PART LABELING</Text>
              <Text style={styles.screenTitle}>Engine bay</Text>
              <Text style={styles.bodyText}>Scan a live camera view by capturing a photo, or choose an image from your phone.</Text>

              <View style={styles.keyCard}>
                <Text style={styles.inputLabel}>OPENROUTER CONNECTION</Text>
                <Text style={styles.keyHint}>
                  {OPENROUTER_API_KEY
                    ? `Ready · ${MODEL_ID}`
                    : 'Add your key to mobile/.env.local, then restart Expo.'}
                </Text>
              </View>

              <View style={styles.photoActions}>
                <Pressable style={styles.primaryButton} onPress={openLiveCamera}>
                  <Text style={styles.primaryButtonText}>Open live camera</Text>
                  <Text style={styles.primaryButtonArrow}>⌾</Text>
                </Pressable>
                <Pressable style={styles.secondaryButton} onPress={choosePhoto}>
                  <Text style={styles.secondaryButtonText}>Choose a photo</Text>
                  <Text style={styles.secondaryButtonIcon}>▧</Text>
                </Pressable>
              </View>

              {cameraOpen ? (
                <View style={styles.cameraFrame}>
                  <CameraView
                    ref={cameraRef}
                    style={styles.cameraPreview}
                    facing="back"
                    mode="picture"
                    onCameraReady={() => setCameraReady(true)}
                    onMountError={({ message }) => Alert.alert('Camera error', message)}
                  />
                  <Pressable style={styles.closeCamera} onPress={() => setCameraOpen(false)}>
                    <Text style={styles.closeCameraText}>×</Text>
                  </Pressable>
                  <View style={styles.cameraHint}><Text style={styles.cameraHintText}>Frame the engine bay, then capture to scan</Text></View>
                </View>
              ) : photo ? (
                <View style={styles.photoCard}>
                  <View style={styles.resultImageStage}>
                    <Image source={{ uri: photo.uri }} style={styles.resultPreview} resizeMode="contain" />
                    {scanResult && <Pressable accessibilityRole="button" accessibilityLabel="View engine bay image full screen" style={styles.expandButton} onPress={() => setFullScreenImage(true)}><Text style={styles.expandIcon}>⛶</Text></Pressable>}
                    {scanResult?.parts.map((part, index) => (
                      <View
                        key={`${part.name}-${index}`}
                        style={[
                          styles.detectionBox,
                          {
                            left: offsetX + (part.x / 1000) * displayedWidth,
                            top: offsetY + (part.y / 1000) * displayedHeight,
                            width: Math.max(28, (part.width / 1000) * displayedWidth),
                            height: Math.max(28, (part.height / 1000) * displayedHeight),
                            borderColor: PART_COLORS[index % PART_COLORS.length],
                            backgroundColor: `${PART_COLORS[index % PART_COLORS.length]}22`,
                          },
                        ]}
                      >
                        <Text style={[styles.detectionLabel, { backgroundColor: PART_COLORS[index % PART_COLORS.length] }]}>{index + 1}</Text>
                      </View>
                    ))}
                  </View>
                  <Text style={styles.photoCaption}>Tap ⛶ to enlarge. AI labels are approximate; check your owner’s manual.</Text>
                </View>
              ) : (
                <View style={styles.emptyPhoto}>
                  <Text style={styles.emptyPhotoIcon}>⚙</Text>
                  <Text style={styles.emptyPhotoTitle}>Your engine-bay photo goes here</Text>
                  <Text style={styles.emptyPhotoText}>Use good light and frame as many parts as you can.</Text>
                </View>
              )}

              {photo && !cameraOpen && (
                <Pressable
                  disabled={scanning}
                  style={[styles.primaryButton, styles.scanButton, scanning && styles.disabledButton]}
                  onPress={() => void scanImage(photo)}
                >
                  {scanning ? <ActivityIndicator color="#152013" /> : <Text style={styles.primaryButtonText}>Scan and label parts</Text>}
                  {!scanning && <Text style={styles.primaryButtonArrow}>⌕</Text>}
                </Pressable>
              )}

              {cameraOpen && (
                <Pressable
                  disabled={!cameraReady || scanning}
                  style={[styles.primaryButton, styles.scanButton, (!cameraReady || scanning) && styles.disabledButton]}
                  onPress={() => void captureAndScan()}
                >
                  {scanning ? <ActivityIndicator color="#152013" /> : <Text style={styles.primaryButtonText}>Capture & label parts</Text>}
                  {!scanning && <Text style={styles.primaryButtonArrow}>⌕</Text>}
                </Pressable>
              )}

              {scanning && <Text style={styles.scanningHint}>Looking for visible engine parts…</Text>}

              {scanResult && (
                <View style={styles.results}>
                  <Text style={styles.resultsTitle}>
                    {scanResult.isEngineBay ? `${scanResult.parts.length} part${scanResult.parts.length === 1 ? '' : 's'} labeled` : 'Could not identify an engine bay'}
                  </Text>
                  <Text style={styles.summary}>{scanResult.summary}</Text>
                  {scanResult.parts.map((part, index) => (
                    <View key={`${part.name}-${index}`} style={styles.resultRow}>
                      <View style={[styles.resultNumber, { backgroundColor: PART_COLORS[index % PART_COLORS.length] }]}><Text style={styles.resultNumberText}>{index + 1}</Text></View>
                      <View style={styles.resultCopy}>
                        <Text style={styles.resultName}>{part.name}</Text>
                        <Text style={styles.resultDescription}>{part.description}</Text>
                      </View>
                    </View>
                  ))}
                </View>
              )}
              <Text style={styles.disclaimer}>AutoSense labels visible parts only. It does not diagnose damage or replace your vehicle manual.</Text>
            </View>
          )}
        </ScrollView>

        <Modal visible={fullScreenImage && Boolean(photo)} animationType="fade" supportedOrientations={['landscape']} onRequestClose={() => setFullScreenImage(false)}>
          {photo && <View style={styles.fullScreen}>
            <Image source={{ uri: photo.uri }} style={styles.fullScreenPreview} resizeMode="contain" />
            <Pressable accessibilityRole="button" accessibilityLabel="Close full screen image" style={styles.fullScreenClose} onPress={() => setFullScreenImage(false)}><Text style={styles.closeCameraText}>×</Text></Pressable>
            {scanResult?.parts.map((part, index) => {
              const color = PART_COLORS[index % PART_COLORS.length];
              return <View key={`${part.name}-${index}`} style={[styles.fullScreenBox, { left: fullOffsetX + (part.x / 1000) * fullDisplayedWidth, top: fullOffsetY + (part.y / 1000) * fullDisplayedHeight, width: Math.max(28, (part.width / 1000) * fullDisplayedWidth), height: Math.max(28, (part.height / 1000) * fullDisplayedHeight), borderColor: color, backgroundColor: `${color}22` }]}>
                <Text style={[styles.fullScreenLabel, { backgroundColor: color }]} numberOfLines={1}>{part.name}</Text>
              </View>;
            })}
          </View>}
        </Modal>

        <View style={styles.tabBar}>
          <TabButton icon="⌂" label="Home" active={tab === 'home'} onPress={() => { setCameraOpen(false); setTab('home'); }} />
          <TabButton icon="⚙" label="Engine bay" active={tab === 'engine'} onPress={() => setTab('engine')} />
          <TabButton icon="⚠" label="Warnings" active={tab === 'warnings'} onPress={() => { setCameraOpen(false); setTab('warnings'); }} />
          <TabButton icon="⌕" label="Symptoms" active={tab === 'symptoms'} onPress={() => { setCameraOpen(false); setTab('symptoms'); }} />
          <TabButton icon="▤" label="Report" active={tab === 'report'} onPress={() => { setCameraOpen(false); setTab('report'); }} />
        </View>
      </View>
    </SafeAreaView>
  );
}

function clamp(value: number, min: number, max: number) {
  return Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : min;
}

function getAnswer(payload: OpenRouterResponse) {
  const content = payload.choices?.[0]?.message?.content;
  return (typeof content === 'string'
    ? content
    : content?.map((part) => part.text ?? '').join(''))?.trim() ?? '';
}

function normalizeImageMimeType(mimeType: string | null | undefined) {
  if (mimeType === 'image/png' || mimeType === 'image/webp') return mimeType;
  return 'image/jpeg';
}

function TabButton({ icon, label, active, onPress }: { icon: string; label: string; active: boolean; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="tab" accessibilityState={{ selected: active }} style={styles.tabButton} onPress={onPress}>
      <Text style={[styles.tabIcon, active && styles.activeTabText]}>{icon}</Text>
      <Text style={[styles.tabLabel, active && styles.activeTabText]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: COLORS.background },
  app: { flex: 1 },
  content: { flexGrow: 1, paddingHorizontal: 24, paddingTop: 24, paddingBottom: 28 },
  homeContent: { flex: 1 },
  brandRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  brandMark: { width: 30, height: 30, borderRadius: 10, backgroundColor: COLORS.green, alignItems: 'center', justifyContent: 'center' },
  brandMarkText: { color: '#101A12', fontSize: 18, fontWeight: '900' },
  brand: { color: COLORS.text, fontSize: 17, fontWeight: '700' },
  homeHero: { flex: 1, justifyContent: 'center', paddingBottom: 25 },
  eyebrow: { color: COLORS.green, fontSize: 10, fontWeight: '800', letterSpacing: 2, marginBottom: 14 },
  homeTitle: { color: COLORS.text, fontSize: 43, lineHeight: 49, fontWeight: '700', letterSpacing: -1.5 },
  screenTitle: { color: COLORS.text, fontSize: 34, fontWeight: '700', letterSpacing: -0.8 },
  bodyText: { color: COLORS.muted, fontSize: 14, lineHeight: 21, marginTop: 12 },
  primaryButton: { backgroundColor: COLORS.green, minHeight: 52, borderRadius: 14, paddingHorizontal: 17, flexDirection: 'row', alignItems: 'center', marginTop: 20 },
  primaryButtonText: { color: '#152013', fontSize: 14, fontWeight: '800', flex: 1 },
  primaryButtonArrow: { color: '#152013', fontSize: 22, fontWeight: '600' },
  keyCard: { marginTop: 16, padding: 12, borderRadius: 14, backgroundColor: COLORS.panel, borderColor: COLORS.border, borderWidth: 1 },
  inputLabel: { color: COLORS.muted, fontSize: 9, fontWeight: '800', letterSpacing: 1.4, marginBottom: 8 },
  keyHint: { color: '#718084', fontSize: 10, marginTop: 7 },
  photoActions: { marginTop: 1 },
  secondaryButton: { minHeight: 48, borderRadius: 14, paddingHorizontal: 17, flexDirection: 'row', alignItems: 'center', marginTop: 10, backgroundColor: COLORS.panel, borderColor: COLORS.border, borderWidth: 1 },
  secondaryButtonText: { color: COLORS.text, fontSize: 14, fontWeight: '700', flex: 1 },
  secondaryButtonIcon: { color: COLORS.green, fontSize: 20 },
  emptyPhoto: { height: 190, borderRadius: 16, marginTop: 18, backgroundColor: COLORS.panel, borderColor: COLORS.border, borderWidth: 1, borderStyle: 'dashed', alignItems: 'center', justifyContent: 'center', padding: 20 },
  emptyPhotoIcon: { color: COLORS.green, fontSize: 34, marginBottom: 9 },
  emptyPhotoTitle: { color: COLORS.text, fontSize: 14, fontWeight: '700' },
  emptyPhotoText: { color: COLORS.muted, fontSize: 12, textAlign: 'center', marginTop: 6 },
  cameraFrame: { height: FRAME_HEIGHT, marginTop: 18, borderRadius: 16, overflow: 'hidden', backgroundColor: '#05080B' },
  cameraPreview: { flex: 1 },
  closeCamera: { position: 'absolute', top: 10, right: 10, width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(0,0,0,0.6)' },
  closeCameraText: { color: 'white', fontSize: 24, lineHeight: 27 },
  cameraHint: { position: 'absolute', bottom: 10, alignSelf: 'center', backgroundColor: 'rgba(0,0,0,0.65)', paddingHorizontal: 12, paddingVertical: 7, borderRadius: 20 },
  cameraHintText: { color: 'white', fontSize: 10, fontWeight: '600' },
  photoCard: { marginTop: 18, backgroundColor: COLORS.panel, borderColor: COLORS.border, borderWidth: 1, borderRadius: 16, overflow: 'hidden' },
  resultImageStage: { height: RESULT_IMAGE_HEIGHT, width: '100%', backgroundColor: '#05080B', position: 'relative' },
  resultPreview: { width: '100%', height: RESULT_IMAGE_HEIGHT },
  expandButton: { position: 'absolute', right: 10, top: 10, zIndex: 5, width: 38, height: 38, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(0,0,0,0.72)' },
  expandIcon: { color: 'white', fontSize: 23, lineHeight: 27 },
  detectionBox: { position: 'absolute', borderWidth: 2 },
  detectionLabel: { position: 'absolute', top: -1, left: -1, minWidth: 23, textAlign: 'center', color: '#101820', paddingHorizontal: 5, paddingVertical: 2, fontSize: 12, lineHeight: 16, fontWeight: '900', borderTopLeftRadius: 4, borderTopRightRadius: 4 },
  fullScreen: { flex: 1, backgroundColor: '#05080B', alignItems: 'center', justifyContent: 'center' },
  fullScreenPreview: { width: '100%', height: '100%' },
  fullScreenClose: { position: 'absolute', right: 16, top: 16, zIndex: 10, width: 42, height: 42, borderRadius: 21, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(0,0,0,0.75)' },
  fullScreenBox: { position: 'absolute', borderWidth: 2 },
  fullScreenLabel: { position: 'absolute', top: -27, left: -2, maxWidth: 240, color: '#101820', paddingHorizontal: 7, paddingVertical: 4, fontSize: 13, fontWeight: '800', borderRadius: 5, overflow: 'hidden' },
  photoCaption: { color: COLORS.muted, fontSize: 10, lineHeight: 15, paddingHorizontal: 12, paddingVertical: 9 },
  scanButton: { marginTop: 15 },
  disabledButton: { opacity: 0.45 },
  scanningHint: { color: COLORS.muted, fontSize: 11, textAlign: 'center', marginTop: 11 },
  results: { marginTop: 21, gap: 9 },
  resultsTitle: { color: COLORS.text, fontSize: 16, fontWeight: '700', marginBottom: 2 },
  summary: { color: COLORS.muted, fontSize: 12, lineHeight: 18, marginBottom: 3 },
  resultRow: { flexDirection: 'row', alignItems: 'flex-start', minHeight: 52, backgroundColor: COLORS.panel, borderRadius: 11, padding: 12 },
  resultNumber: { width: 26, height: 26, borderRadius: 8, alignItems: 'center', justifyContent: 'center', marginRight: 10 },
  resultNumberText: { color: '#101820', fontSize: 13, fontWeight: '900' },
  resultCopy: { flex: 1 },
  resultName: { color: COLORS.text, fontSize: 13, fontWeight: '700', textTransform: 'capitalize' },
  resultDescription: { color: COLORS.muted, fontSize: 11, lineHeight: 16, marginTop: 3 },
  disclaimer: { color: '#718084', fontSize: 10, lineHeight: 15, textAlign: 'center', marginTop: 19 },
  tabBar: { flexDirection: 'row', borderTopWidth: 1, borderTopColor: '#1C2931', backgroundColor: '#0D151C', paddingTop: 9, paddingBottom: 8 },
  tabButton: { flex: 1, alignItems: 'center', justifyContent: 'center', minHeight: 48, gap: 2 },
  tabIcon: { color: '#718084', fontSize: 19, lineHeight: 22 },
  tabLabel: { color: '#718084', fontSize: 10, fontWeight: '600' },
  activeTabText: { color: COLORS.green },
});
