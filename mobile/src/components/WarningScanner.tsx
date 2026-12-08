import { CameraView, useCameraPermissions } from 'expo-camera';
import * as ImagePicker from 'expo-image-picker';
import * as ScreenOrientation from 'expo-screen-orientation';
import { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Image,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';

import {
  type DashboardLight,
  type DashboardResult,
  type SessionPhoto,
  type WarningUrgency,
  useVehicleEvidence,
} from '../context/VehicleEvidenceContext';

type OpenRouterResponse = {
  error?: {
    message?: string;
  };
  choices?: {
    message?: {
      content?: string | { text?: string }[] | null;
      refusal?: string;
    };
  }[];
};

const MODEL_ID = 'google/gemini-3.8-flash';

const OPENROUTER_URL =
  'https://openrouter.ai/api/v1/chat/completions';

const OPENROUTER_API_KEY =
  process.env.EXPO_PUBLIC_OPENROUTER_API_KEY?.trim() ?? '';

const COLORS = {
  panel: '#121C24',
  border: '#26343D',
  text: '#F3F6F2',
  muted: '#96A4A8',
  secondaryMuted: '#718084',
  green: '#B8F36B',
  red: '#FF6B6B',
  amber: '#FFBF69',
  blue: '#62B5FF',
  darkGreen: '#152013',
  black: '#05080B',
};
const PART_COLORS = ['#7DE3FF', '#FFD166', '#FF7A90', '#B8F36B', '#C5A3FF', '#FF9F5A', '#59D3B8', '#F49BD1'];
const RESULT_IMAGE_HEIGHT = 340;
const CALLOUT_SIZE = 32;

const WARNING_SCHEMA = {
  type: 'json_schema',
  json_schema: {
    name: 'dashboard_warning_light_scan',
    strict: true,
    schema: {
      type: 'object',
      properties: {
        isDashboard: {
          type: 'boolean',
        },
        summary: {
          type: 'string',
        },
        lights: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              name: {
                type: 'string',
              },
              color: {
                type: 'string',
              },
              meaning: {
                type: 'string',
              },
              urgency: {
                type: 'string',
                enum: [
                  'stop_safely',
                  'service_soon',
                  'check_when_convenient',
                ],
              },
              confidence: {
                type: 'string',
                enum: ['high', 'medium', 'low'],
              },
              x: { type: 'number' },
              y: { type: 'number' },
              width: { type: 'number' },
              height: { type: 'number' },
            },
            required: [
              'name',
              'color',
              'meaning',
              'urgency',
              'confidence',
              'x',
              'y',
              'width',
              'height',
            ],
            additionalProperties: false,
          },
        },
      },
      required: ['isDashboard', 'summary', 'lights'],
      additionalProperties: false,
    },
  },
} as const;

export default function WarningScanner() {
  const { dashboardEvidence, setDashboardEvidence } =
    useVehicleEvidence();

  const [photo, setPhoto] = useState<SessionPhoto | null>(
    dashboardEvidence?.photo ?? null,
  );

  const [result, setResult] =
    useState<DashboardResult | null>(
      dashboardEvidence?.result ?? null,
    );

  const [cameraOpen, setCameraOpen] = useState(false);
  const [cameraReady, setCameraReady] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [fullScreenImage, setFullScreenImage] = useState(false);
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();

  const [permission, requestPermission] =
    useCameraPermissions();

  const cameraRef = useRef<CameraView>(null);

  useEffect(() => {
    if (!fullScreenImage) return undefined;
    void ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.LANDSCAPE);
    return () => { void ScreenOrientation.unlockAsync(); };
  }, [fullScreenImage]);

  const choosePhoto = async () => {
    try {
      const picked =
        await ImagePicker.launchImageLibraryAsync({
          mediaTypes: ['images'],
          allowsEditing: true,
          aspect: [4, 3],
          quality: 0.7,
          base64: true,
        });

      if (picked.canceled || !picked.assets[0]) {
        return;
      }

      const asset = picked.assets[0];

      if (!asset.base64) {
        Alert.alert(
          'Could not read photo',
          'Please choose another image.',
        );
        return;
      }

      const nextPhoto: SessionPhoto = {
        uri: asset.uri,
        base64: asset.base64,
        mimeType: normalizeMimeType(asset.mimeType),
        width: asset.width,
        height: asset.height,
      };

      setPhoto(nextPhoto);
      setResult(null);

      setDashboardEvidence({
        photo: nextPhoto,
        result: null,
      });
    } catch (error) {
      Alert.alert(
        'Photo error',
        error instanceof Error
          ? error.message
          : 'Could not choose the photo.',
      );
    }
  };

  const openCamera = async () => {
    if (!permission?.granted) {
      const requested = await requestPermission();

      if (!requested.granted) {
        Alert.alert(
          'Camera permission needed',
          'Allow AutoSense to photograph your dashboard.',
        );
        return;
      }
    }

    setCameraReady(false);
    setCameraOpen(true);
  };

  const closeCamera = () => {
    setCameraOpen(false);
    setCameraReady(false);
  };

  const capturePhoto = async () => {
    if (!cameraRef.current || !cameraReady) {
      return;
    }

    try {
      const captured =
        await cameraRef.current.takePictureAsync({
          quality: 0.7,
          base64: true,
        });

      if (!captured.base64) {
        throw new Error(
          'The camera did not return image data.',
        );
      }

      const nextPhoto: SessionPhoto = {
        uri: captured.uri,
        base64: captured.base64,
        mimeType: 'image/jpeg',
        width: captured.width,
        height: captured.height,
      };

      setPhoto(nextPhoto);
      setResult(null);

      setDashboardEvidence({
        photo: nextPhoto,
        result: null,
      });

      closeCamera();

      await scanWarningLights(nextPhoto);
    } catch (error) {
      Alert.alert(
        'Camera error',
        error instanceof Error
          ? error.message
          : 'Could not capture the photo.',
      );
    }
  };

  const scanWarningLights = async (
    image: SessionPhoto,
  ) => {
    if (!OPENROUTER_API_KEY) {
      Alert.alert(
        'OpenRouter key not configured',
        'Add EXPO_PUBLIC_OPENROUTER_API_KEY to mobile/.env.local, then restart Expo.',
      );
      return;
    }

    setScanning(true);
    setResult(null);

    setDashboardEvidence({
      photo: image,
      result: null,
    });

    try {
      const messages = [
        {
          role: 'system',
          content:
            'You identify illuminated vehicle dashboard warning symbols from photos. Return only the requested JSON. Identify only clearly visible illuminated symbols. For each identified symbol, include an approximate bounding box x, y, width, height using coordinates from 0 to 1000 relative to the full image, top-left origin. Do not invent or infer symbols that are not visibly illuminated. A static photo cannot reliably prove whether the engine is running. If many unrelated warning lights are illuminated together, recognize that this may be the normal ignition startup or bulb-check cycle. Mention this possibility in the summary and explain that the user should check whether the lights remain illuminated after the engine starts. Do not assign stop_safely solely because a symbol is red when the engine state is unknown. Use stop_safely only when the image provides strong visual evidence of an immediate hazard. Otherwise use service_soon or check_when_convenient. Never make a definitive diagnosis, claim that a component has failed, or guarantee that the vehicle is safe to drive. Exact meanings vary by vehicle, so tell the user to confirm results in the owner manual. Return no more than 8 lights. If this is not a vehicle dashboard, set isDashboard to false and return no lights.',
        },
        {
          role: 'user',
          content: [
            {
              type: 'text',
              text: 'Identify only the clearly illuminated dashboard symbols. Give a concise possible meaning, cautious urgency, visual confidence, and approximate bounding box for each.',
            },
            {
              type: 'image_url',
              image_url: {
                url: `data:${image.mimeType};base64,${image.base64}`,
              },
            },
          ],
        },
      ];

      const request = (
        responseFormat:
          | typeof WARNING_SCHEMA
          | { type: 'json_object' },
      ) =>
        fetch(OPENROUTER_URL, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${OPENROUTER_API_KEY}`,
            'Content-Type': 'application/json',
            'X-Title': 'AutoSense',
          },
          body: JSON.stringify({
            model: MODEL_ID,
            temperature: 0.1,
            max_completion_tokens: 1500,
            response_format: responseFormat,
            provider: {
              require_parameters: true,
            },
            messages,
          }),
        });

      let response = await request(WARNING_SCHEMA);

      let payload = (await response
        .json()
        .catch(() => ({}))) as OpenRouterResponse;

      let answer = getAnswer(payload);

      // Some providers support JSON mode but not strict
      // JSON-schema mode, so retry with ordinary JSON mode.
      if (
        response.status === 400 ||
        (response.ok && !answer)
      ) {
        response = await request({
          type: 'json_object',
        });

        payload = (await response
          .json()
          .catch(() => ({}))) as OpenRouterResponse;

        answer = getAnswer(payload);
      }

      if (!response.ok) {
        throw new Error(
          payload.error?.message ||
            `OpenRouter returned ${response.status}.`,
        );
      }

      if (!answer) {
        throw new Error(
          payload.choices?.[0]?.message?.refusal ||
            'The model returned no result.',
        );
      }

      const parsed = parseJsonObject(answer);
      const nextResult = parseWarningScanResult(parsed);

      setResult(nextResult);

      setDashboardEvidence({
        photo: image,
        result: nextResult,
      });
    } catch (error) {
      Alert.alert(
        'Scan failed',
        error instanceof Error
          ? error.message
          : 'Could not complete the scan.',
      );
    } finally {
      setScanning(false);
    }
  };

  return (
    <View>
      <Text style={styles.eyebrow}>
        DASHBOARD SYMBOL GUIDE
      </Text>

      <Text style={styles.title}>Warning lights</Text>

      <Text style={styles.body}>
        Photograph your dashboard to identify
        illuminated symbols and understand what to do
        next.
      </Text>

      <View style={styles.connectionCard}>
        <Text style={styles.label}>
          OPENROUTER CONNECTION
        </Text>

        <Text style={styles.connectionText}>
          {OPENROUTER_API_KEY
            ? `Ready · ${MODEL_ID}`
            : 'Add your key to mobile/.env.local, then restart Expo.'}
        </Text>
      </View>

      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Open dashboard camera"
        style={styles.primaryButton}
        onPress={() => void openCamera()}
      >
        <Text style={styles.primaryButtonText}>
          Open live camera
        </Text>

        <Text
          accessible={false}
          style={styles.buttonIcon}
        >
          ⌾
        </Text>
      </Pressable>

      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Choose a dashboard photo"
        style={styles.secondaryButton}
        onPress={() => void choosePhoto()}
      >
        <Text style={styles.secondaryButtonText}>
          Choose a dashboard photo
        </Text>

        <Text
          accessible={false}
          style={styles.secondaryIcon}
        >
          ▧
        </Text>
      </Pressable>

      {cameraOpen ? (
        <View style={styles.cameraFrame}>
          <CameraView
            ref={cameraRef}
            style={styles.camera}
            facing="back"
            mode="picture"
            onCameraReady={() => setCameraReady(true)}
          />

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Close camera"
            style={styles.closeButton}
            onPress={closeCamera}
          >
            <Text style={styles.closeText}>×</Text>
          </Pressable>

          <View style={styles.cameraHint}>
            <Text style={styles.cameraHintText}>
              Park safely and keep illuminated symbols
              in focus
            </Text>
          </View>
        </View>
      ) : photo ? (
        <View style={styles.photoCard}>
          {(() => {
            const ratio = photo.width && photo.height ? photo.width / photo.height : 4 / 3;
            const frameWidth = windowWidth - 50;
            const shownWidth = Math.min(frameWidth, RESULT_IMAGE_HEIGHT * ratio);
            const shownHeight = Math.min(RESULT_IMAGE_HEIGHT, frameWidth / ratio);
            const offsetX = (frameWidth - shownWidth) / 2;
            const offsetY = (RESULT_IMAGE_HEIGHT - shownHeight) / 2;
            return <View style={styles.imageStage}>
              <Image accessibilityLabel="Selected dashboard photo" source={{ uri: photo.uri }} style={styles.preview} resizeMode="contain" />
              {result && <Pressable accessibilityRole="button" accessibilityLabel="View dashboard image full screen" style={styles.expandButton} onPress={() => setFullScreenImage(true)}><Text style={styles.expandIcon}>⛶</Text></Pressable>}
              {result && <WarningAnnotations lights={result.lights} width={frameWidth} height={RESULT_IMAGE_HEIGHT} imageLeft={offsetX} imageTop={offsetY} imageWidth={shownWidth} imageHeight={shownHeight} />}
            </View>;
          })()}

          <Text style={styles.caption}>
            Tap ⛶ to enlarge. Confirm every result in your owner’s manual.
          </Text>
        </View>
      ) : (
        <View style={styles.emptyCard}>
          <Text
            accessible={false}
            style={styles.emptyIcon}
          >
            ⚠
          </Text>

          <Text style={styles.emptyTitle}>
            Your dashboard photo goes here
          </Text>

          <Text style={styles.emptyText}>
            Reduce glare and keep illuminated symbols
            clearly visible.
          </Text>
        </View>
      )}

      {cameraOpen ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Capture dashboard photo and identify warning lights"
          accessibilityState={{
            disabled: !cameraReady || scanning,
            busy: scanning,
          }}
          disabled={!cameraReady || scanning}
          style={[
            styles.primaryButton,
            (!cameraReady || scanning) &&
              styles.disabled,
          ]}
          onPress={() => void capturePhoto()}
        >
          {scanning ? (
            <ActivityIndicator color={COLORS.darkGreen} />
          ) : (
            <Text style={styles.primaryButtonText}>
              Capture &amp; identify
            </Text>
          )}

          {!scanning && (
            <Text
              accessible={false}
              style={styles.buttonIcon}
            >
              ⌕
            </Text>
          )}
        </Pressable>
      ) : photo ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Identify warning lights in selected photo"
          accessibilityState={{
            disabled: scanning,
            busy: scanning,
          }}
          disabled={scanning}
          style={[
            styles.primaryButton,
            scanning && styles.disabled,
          ]}
          onPress={() => void scanWarningLights(photo)}
        >
          {scanning ? (
            <ActivityIndicator color={COLORS.darkGreen} />
          ) : (
            <Text style={styles.primaryButtonText}>
              Identify warning lights
            </Text>
          )}

          {!scanning && (
            <Text
              accessible={false}
              style={styles.buttonIcon}
            >
              ⌕
            </Text>
          )}
        </Pressable>
      ) : null}

      {scanning && (
        <Text
          accessibilityLiveRegion="polite"
          style={styles.scanningText}
        >
          Looking for illuminated dashboard symbols…
        </Text>
      )}

      {result && (
        <View
          accessibilityLiveRegion="polite"
          style={styles.results}
        >
          <Text style={styles.resultsTitle}>
            {result.isDashboard
              ? `${result.lights.length} warning light${
                  result.lights.length === 1 ? '' : 's'
                } identified`
              : 'Could not identify a dashboard'}
          </Text>

          <Text style={styles.summary}>
            {result.summary}
          </Text>

          {result.lights.map((light, index) => (
            <View
              key={`${light.name}-${index}`}
              style={styles.resultCard}
            >
              <View style={[styles.numberBadge, { backgroundColor: PART_COLORS[index % PART_COLORS.length] }]}><Text style={styles.numberText}>{index + 1}</Text></View>

              <View style={styles.resultCopy}>
                <View style={styles.resultHeader}>
                  <Text style={styles.resultName}>
                    {light.name}
                  </Text>

                  <View
                    style={[
                      styles.badge,
                      {
                        backgroundColor:
                          urgencyBackground(
                            light.urgency,
                          ),
                      },
                    ]}
                  >
                    <Text style={styles.badgeText}>
                      {urgencyLabel(light.urgency)}
                    </Text>
                  </View>
                </View>

                <Text style={styles.meaning}>
                  {light.meaning}
                </Text>

                <Text style={styles.confidence}>
                  {light.color} · {light.confidence}{' '}
                  visual confidence
                </Text>
              </View>
            </View>
          ))}
        </View>
      )}

      <Text style={styles.disclaimer}>
        AutoSense provides general guidance, not a
        diagnosis. Follow your owner’s manual and seek
        professional help when unsure.
      </Text>

      <Modal visible={fullScreenImage && Boolean(photo)} animationType="fade" supportedOrientations={['landscape']} onRequestClose={() => setFullScreenImage(false)}>
        {photo && (() => {
          const ratio = photo.width && photo.height ? photo.width / photo.height : 4 / 3;
          const shownWidth = Math.min(windowWidth, windowHeight * ratio);
          const shownHeight = Math.min(windowHeight, windowWidth / ratio);
          const offsetX = (windowWidth - shownWidth) / 2;
          const offsetY = (windowHeight - shownHeight) / 2;
          return <View style={styles.fullScreen}>
            <Image source={{ uri: photo.uri }} style={styles.fullScreenPreview} resizeMode="contain" />
            <Pressable accessibilityRole="button" accessibilityLabel="Close full screen image" style={styles.fullScreenClose} onPress={() => setFullScreenImage(false)}><Text style={styles.closeText}>×</Text></Pressable>
            {result && <WarningAnnotations lights={result.lights} width={windowWidth} height={windowHeight} imageLeft={offsetX} imageTop={offsetY} imageWidth={shownWidth} imageHeight={shownHeight} fullScreen />}
          </View>;
        })()}
      </Modal>
    </View>
  );
}

function WarningAnnotations({
  lights,
  width,
  height,
  imageLeft,
  imageTop,
  imageWidth,
  imageHeight,
  fullScreen = false,
}: {
  lights: DashboardLight[];
  width: number;
  height: number;
  imageLeft: number;
  imageTop: number;
  imageWidth: number;
  imageHeight: number;
  fullScreen?: boolean;
}) {
  const markerStyle = fullScreen ? styles.fullScreenCallout : styles.detectionCallout;
  const labelStyle = fullScreen ? styles.fullScreenCalloutLabel : styles.detectionCalloutLabel;
  const placements = getCalloutPlacements(lights, width, height, imageLeft, imageTop, imageWidth, imageHeight);
  return <View pointerEvents="none" style={styles.annotationLayer}>{placements.map(({ x, y, startX, startY, endX, endY }, index) => {
    const color = PART_COLORS[index % PART_COLORS.length];
    const dx = endX - startX;
    const dy = endY - startY;
    const length = Math.sqrt(dx * dx + dy * dy);
    const angle = Math.atan2(dy, dx) * 180 / Math.PI;
    if (length < 1) return null;
    return <View key={`${lights[index].name}-${index}`} style={styles.annotationItem}>
      <View style={[styles.calloutLine, { left: (startX + endX) / 2 - length / 2, top: (startY + endY) / 2 - 1, width: length, backgroundColor: color, transform: [{ rotate: `${angle}deg` }] }]} />
      <View style={[markerStyle, { left: x, top: y, borderColor: color, backgroundColor: `${COLORS.black}E8` }]}>
        <Text style={[labelStyle, { color }]}>{index + 1}</Text>
      </View>
    </View>;
  })}</View>;
}

type CalloutRect = { left: number; top: number; right: number; bottom: number };
type CalloutPlacement = { x: number; y: number; startX: number; startY: number; endX: number; endY: number };

function getCalloutPlacements(lights: DashboardLight[], width: number, height: number, imageLeft: number, imageTop: number, imageWidth: number, imageHeight: number): CalloutPlacement[] {
  const targets = lights.map((light) => ({
    left: imageLeft + light.x / 1000 * imageWidth,
    top: imageTop + light.y / 1000 * imageHeight,
    right: imageLeft + (light.x + light.width) / 1000 * imageWidth,
    bottom: imageTop + (light.y + light.height) / 1000 * imageHeight,
  }));
  const placements: CalloutPlacement[] = [];
  const size = CALLOUT_SIZE;
  const gap = 9;
  const directions = [[0, -1], [1, 0], [0, 1], [-1, 0], [0.7, -0.7], [0.7, 0.7], [-0.7, 0.7], [-0.7, -0.7]];

  targets.forEach((target, index) => {
    const cx = (target.left + target.right) / 2;
    const cy = (target.top + target.bottom) / 2;
    let best: CalloutPlacement | null = null;
    let bestScore = Number.POSITIVE_INFINITY;
    for (const distance of [gap + size / 2, gap + size, gap + size * 1.5, gap + size * 2]) {
      for (const [dirX, dirY] of directions) {
        const nx = dirX / Math.hypot(dirX, dirY);
        const ny = dirY / Math.hypot(dirX, dirY);
        const x = cx + nx * (Math.max(size / 2, (target.right - target.left) / 2) + distance) - size / 2;
        const y = cy + ny * (Math.max(size / 2, (target.bottom - target.top) / 2) + distance) - size / 2;
        if (x < 2 || y < 2 || x + size > width - 2 || y + size > height - 2) continue;
        const box: CalloutRect = { left: x, top: y, right: x + size, bottom: y + size };
        const anchor = nearestPointOnRect(cx, cy, box);
        const endpoint = nearestPointOnRect(anchor.x, anchor.y, target, gap / 2);
        let score = Math.hypot(endpoint.x - anchor.x, endpoint.y - anchor.y);
        // Prefer boxes in the photo's unused margin when a target is near an edge.
        if (x < imageLeft || x + size > imageLeft + imageWidth || y < imageTop || y + size > imageTop + imageHeight) score += 10;
        for (const previous of placements) {
          if (rectsOverlap(box, { left: previous.x - 4, top: previous.y - 4, right: previous.x + size + 4, bottom: previous.y + size + 4 })) score += 10000;
        }
        targets.forEach((other, otherIndex) => {
          if (otherIndex !== index && rectsOverlap(box, padRect(other, 3))) score += 10000;
          if (otherIndex !== index && segmentCrossesRect(anchor, endpoint, padRect(other, 5))) score += 10000;
        });
        if (score < bestScore) {
          bestScore = score;
          best = { x, y, startX: anchor.x, startY: anchor.y, endX: endpoint.x, endY: endpoint.y };
        }
      }
    }
    if (best) placements.push(best);
  });
  return placements;
}

function nearestPointOnRect(x: number, y: number, rect: CalloutRect, inset = 0) {
  return { x: Math.min(rect.right - inset, Math.max(rect.left + inset, x)), y: Math.min(rect.bottom - inset, Math.max(rect.top + inset, y)) };
}

function padRect(rect: CalloutRect, amount: number): CalloutRect {
  return { left: rect.left - amount, top: rect.top - amount, right: rect.right + amount, bottom: rect.bottom + amount };
}

function rectsOverlap(a: CalloutRect, b: CalloutRect) {
  return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
}

function segmentCrossesRect(start: { x: number; y: number }, end: { x: number; y: number }, rect: CalloutRect) {
  for (let step = 1; step <= 12; step += 1) {
    const ratio = step / 13;
    const x = start.x + (end.x - start.x) * ratio;
    const y = start.y + (end.y - start.y) * ratio;
    if (x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom) return true;
  }
  return false;
}

function getAnswer(payload: OpenRouterResponse) {
  const content =
    payload.choices?.[0]?.message?.content;

  if (typeof content === 'string') {
    return content.trim();
  }

  if (Array.isArray(content)) {
    return content
      .map((part) => part.text ?? '')
      .join('')
      .trim();
  }

  return '';
}

function parseJsonObject(answer: string): unknown {
  const firstBrace = answer.indexOf('{');
  const lastBrace = answer.lastIndexOf('}');

  if (firstBrace < 0 || lastBrace <= firstBrace) {
    throw new Error(
      'The model returned an unexpected response. Please try again.',
    );
  }

  try {
    return JSON.parse(
      answer.slice(firstBrace, lastBrace + 1),
    ) as unknown;
  } catch {
    throw new Error(
      'The model returned invalid warning-light data. Please try again.',
    );
  }
}

function parseWarningScanResult(
  value: unknown,
): DashboardResult {
  if (!isRecord(value)) {
    throw new Error(
      'The model did not return usable warning-light results.',
    );
  }

  if (
    typeof value.isDashboard !== 'boolean' ||
    typeof value.summary !== 'string' ||
    !Array.isArray(value.lights)
  ) {
    throw new Error(
      'The model did not return usable warning-light results.',
    );
  }

  const lights = value.lights
    .map(parseDashboardLight)
    .filter(
      (light): light is DashboardLight =>
        light !== null,
    )
    .slice(0, 8);

  const summary =
    value.summary.trim() ||
    (value.isDashboard
      ? 'Dashboard scan complete.'
      : 'This image does not appear to show a vehicle dashboard.');

  return {
    isDashboard: value.isDashboard,
    summary,
    lights: value.isDashboard ? lights : [],
  };
}

function parseDashboardLight(
  value: unknown,
): DashboardLight | null {
  if (!isRecord(value)) {
    return null;
  }

  const {
    name,
    color,
    meaning,
    urgency,
    confidence,
    x,
    y,
    width,
    height,
  } = value;

  if (
    typeof name !== 'string' ||
    typeof color !== 'string' ||
    typeof meaning !== 'string' ||
    typeof x !== 'number' ||
    typeof y !== 'number' ||
    typeof width !== 'number' ||
    typeof height !== 'number' ||
    !isWarningUrgency(urgency) ||
    !isConfidence(confidence)
  ) {
    return null;
  }

  const cleanName = name.trim();
  const cleanColor = color.trim();
  const cleanMeaning = meaning.trim();

  if (!cleanName || !cleanColor || !cleanMeaning) {
    return null;
  }

  return {
    name: cleanName,
    color: cleanColor,
    meaning: cleanMeaning,
    urgency,
    confidence,
    x: clamp(x, 0, 1000),
    y: clamp(y, 0, 1000),
    width: clamp(width, 0, 1000),
    height: clamp(height, 0, 1000),
  };
}

function clamp(value: number, min: number, max: number) {
  return Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : min;
}

function isRecord(
  value: unknown,
): value is Record<string, unknown> {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value)
  );
}

function isWarningUrgency(
  value: unknown,
): value is WarningUrgency {
  return (
    value === 'stop_safely' ||
    value === 'service_soon' ||
    value === 'check_when_convenient'
  );
}

function isConfidence(
  value: unknown,
): value is DashboardLight['confidence'] {
  return (
    value === 'high' ||
    value === 'medium' ||
    value === 'low'
  );
}

function normalizeMimeType(
  mimeType: string | null | undefined,
): SessionPhoto['mimeType'] {
  if (
    mimeType === 'image/png' ||
    mimeType === 'image/webp'
  ) {
    return mimeType;
  }

  return 'image/jpeg';
}

function urgencyLabel(urgency: WarningUrgency) {
  if (urgency === 'stop_safely') {
    return 'STOP SAFELY';
  }

  if (urgency === 'service_soon') {
    return 'SERVICE SOON';
  }

  return 'CHECK SOON';
}

function urgencyBackground(
  urgency: WarningUrgency,
) {
  if (urgency === 'stop_safely') {
    return 'rgba(255,107,107,0.18)';
  }

  if (urgency === 'service_soon') {
    return 'rgba(255,191,105,0.18)';
  }

  return 'rgba(184,243,107,0.14)';
}

const styles = StyleSheet.create({
  eyebrow: {
    color: COLORS.green,
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 2,
    marginBottom: 14,
  },
  title: {
    color: COLORS.text,
    fontSize: 34,
    fontWeight: '700',
    letterSpacing: -0.8,
  },
  body: {
    color: COLORS.muted,
    fontSize: 14,
    lineHeight: 21,
    marginTop: 12,
  },
  connectionCard: {
    marginTop: 16,
    padding: 12,
    borderRadius: 14,
    backgroundColor: COLORS.panel,
    borderColor: COLORS.border,
    borderWidth: 1,
  },
  label: {
    color: COLORS.muted,
    fontSize: 9,
    fontWeight: '800',
    letterSpacing: 1.4,
  },
  connectionText: {
    color: COLORS.secondaryMuted,
    fontSize: 10,
    marginTop: 8,
  },
  primaryButton: {
    minHeight: 52,
    marginTop: 16,
    paddingHorizontal: 17,
    borderRadius: 14,
    backgroundColor: COLORS.green,
    flexDirection: 'row',
    alignItems: 'center',
  },
  primaryButtonText: {
    color: COLORS.darkGreen,
    fontSize: 14,
    fontWeight: '800',
    flex: 1,
  },
  buttonIcon: {
    color: COLORS.darkGreen,
    fontSize: 22,
    fontWeight: '600',
  },
  secondaryButton: {
    minHeight: 48,
    marginTop: 10,
    paddingHorizontal: 17,
    borderRadius: 14,
    borderColor: COLORS.border,
    borderWidth: 1,
    backgroundColor: COLORS.panel,
    flexDirection: 'row',
    alignItems: 'center',
  },
  secondaryButtonText: {
    color: COLORS.text,
    fontSize: 14,
    fontWeight: '700',
    flex: 1,
  },
  secondaryIcon: {
    color: COLORS.green,
    fontSize: 20,
  },
  cameraFrame: {
    height: 250,
    marginTop: 18,
    borderRadius: 16,
    overflow: 'hidden',
    backgroundColor: COLORS.black,
  },
  camera: {
    flex: 1,
  },
  closeButton: {
    position: 'absolute',
    top: 10,
    right: 10,
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: 'rgba(0,0,0,0.6)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  closeText: {
    color: COLORS.text,
    fontSize: 24,
    lineHeight: 27,
  },
  cameraHint: {
    position: 'absolute',
    bottom: 10,
    alignSelf: 'center',
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 20,
    backgroundColor: 'rgba(0,0,0,0.68)',
  },
  cameraHintText: {
    color: COLORS.text,
    fontSize: 10,
    fontWeight: '600',
  },
  photoCard: {
    marginTop: 18,
    borderColor: COLORS.border,
    borderWidth: 1,
    borderRadius: 16,
    overflow: 'hidden',
    backgroundColor: COLORS.panel,
  },
  imageStage: {
    height: RESULT_IMAGE_HEIGHT,
    width: '100%',
    position: 'relative',
    backgroundColor: COLORS.black,
  },
  preview: {
    width: '100%',
    height: RESULT_IMAGE_HEIGHT,
    backgroundColor: COLORS.black,
  },
  expandButton: { position: 'absolute', right: 10, top: 10, zIndex: 5, width: 38, height: 38, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(0,0,0,0.72)' },
  expandIcon: { color: 'white', fontSize: 23, lineHeight: 27 },
  annotationLayer: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, zIndex: 4 },
  annotationItem: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0 },
  calloutLine: { position: 'absolute', height: 2, zIndex: 4 },
  detectionCallout: { position: 'absolute', width: CALLOUT_SIZE, height: CALLOUT_SIZE, borderWidth: 2, borderRadius: 9, alignItems: 'center', justifyContent: 'center', zIndex: 6 },
  detectionCalloutLabel: { fontSize: 14, fontWeight: '900' },
  fullScreen: { flex: 1, backgroundColor: COLORS.black, alignItems: 'center', justifyContent: 'center' },
  fullScreenPreview: { width: '100%', height: '100%' },
  fullScreenClose: { position: 'absolute', right: 16, top: 16, zIndex: 10, width: 42, height: 42, borderRadius: 21, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(0,0,0,0.75)' },
  fullScreenCallout: { position: 'absolute', width: CALLOUT_SIZE, height: CALLOUT_SIZE, borderWidth: 2, borderRadius: 9, alignItems: 'center', justifyContent: 'center', zIndex: 6 },
  fullScreenCalloutLabel: { fontSize: 16, fontWeight: '900' },
  caption: {
    color: COLORS.muted,
    fontSize: 10,
    lineHeight: 15,
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  emptyCard: {
    height: 190,
    marginTop: 18,
    padding: 20,
    borderRadius: 16,
    borderColor: COLORS.border,
    borderWidth: 1,
    borderStyle: 'dashed',
    backgroundColor: COLORS.panel,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyIcon: {
    color: COLORS.green,
    fontSize: 34,
    marginBottom: 9,
  },
  emptyTitle: {
    color: COLORS.text,
    fontSize: 14,
    fontWeight: '700',
  },
  emptyText: {
    color: COLORS.muted,
    fontSize: 12,
    textAlign: 'center',
    marginTop: 6,
  },
  disabled: {
    opacity: 0.45,
  },
  scanningText: {
    color: COLORS.muted,
    fontSize: 11,
    textAlign: 'center',
    marginTop: 11,
  },
  results: {
    marginTop: 21,
    gap: 9,
  },
  resultsTitle: {
    color: COLORS.text,
    fontSize: 16,
    fontWeight: '700',
  },
  summary: {
    color: COLORS.muted,
    fontSize: 12,
    lineHeight: 18,
    marginBottom: 3,
  },
  resultCard: {
    minHeight: 68,
    padding: 12,
    borderRadius: 11,
    backgroundColor: COLORS.panel,
    flexDirection: 'row',
    alignItems: 'flex-start',
  },
  numberBadge: {
    width: 26,
    height: 26,
    marginRight: 10,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  numberText: {
    color: '#101820',
    fontSize: 13,
    fontWeight: '900',
  },
  resultCopy: {
    flex: 1,
  },
  resultHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  resultName: {
    color: COLORS.text,
    fontSize: 13,
    fontWeight: '700',
    flex: 1,
  },
  badge: {
    borderRadius: 999,
    paddingHorizontal: 7,
    paddingVertical: 4,
  },
  badgeText: {
    color: COLORS.text,
    fontSize: 8,
    fontWeight: '800',
    letterSpacing: 0.4,
  },
  meaning: {
    color: COLORS.muted,
    fontSize: 11,
    lineHeight: 16,
    marginTop: 5,
  },
  confidence: {
    color: COLORS.secondaryMuted,
    fontSize: 9,
    marginTop: 6,
    textTransform: 'capitalize',
  },
  disclaimer: {
    color: COLORS.secondaryMuted,
    fontSize: 10,
    lineHeight: 15,
    textAlign: 'center',
    marginTop: 19,
  },
});
