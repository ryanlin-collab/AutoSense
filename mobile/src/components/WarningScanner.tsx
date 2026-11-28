import { CameraView, useCameraPermissions } from 'expo-camera';
import * as ImagePicker from 'expo-image-picker';
import { useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Image,
  Pressable,
  StyleSheet,
  Text,
  View,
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
            },
            required: [
              'name',
              'color',
              'meaning',
              'urgency',
              'confidence',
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

  const [permission, requestPermission] =
    useCameraPermissions();

  const cameraRef = useRef<CameraView>(null);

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
            'You identify illuminated vehicle dashboard warning symbols from photos. Return only the requested JSON. Identify only clearly visible illuminated symbols. Do not invent or infer symbols that are not visibly illuminated. A static photo cannot reliably prove whether the engine is running. If many unrelated warning lights are illuminated together, recognize that this may be the normal ignition startup or bulb-check cycle. Mention this possibility in the summary and explain that the user should check whether the lights remain illuminated after the engine starts. Do not assign stop_safely solely because a symbol is red when the engine state is unknown. Use stop_safely only when the image provides strong visual evidence of an immediate hazard. Otherwise use service_soon or check_when_convenient. Never make a definitive diagnosis, claim that a component has failed, or guarantee that the vehicle is safe to drive. Exact meanings vary by vehicle, so tell the user to confirm results in the owner manual. Return no more than 8 lights. If this is not a vehicle dashboard, set isDashboard to false and return no lights.',
        },
        {
          role: 'user',
          content: [
            {
              type: 'text',
              text: 'Identify only the clearly illuminated dashboard symbols. Give a concise possible meaning, cautious urgency, and visual confidence for each.',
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
          <Image
            accessibilityLabel="Selected dashboard photo"
            source={{ uri: photo.uri }}
            style={styles.preview}
            resizeMode="contain"
          />

          <Text style={styles.caption}>
            Confirm every result in your vehicle
            owner’s manual.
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
              <View
                accessible={false}
                style={[
                  styles.dot,
                  {
                    backgroundColor: warningColor(
                      light.color,
                    ),
                  },
                ]}
              />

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
    </View>
  );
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
  } = value;

  if (
    typeof name !== 'string' ||
    typeof color !== 'string' ||
    typeof meaning !== 'string' ||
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
  };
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

function warningColor(color: string) {
  const normalized = color.toLowerCase();

  if (normalized.includes('red')) {
    return COLORS.red;
  }

  if (
    normalized.includes('amber') ||
    normalized.includes('orange') ||
    normalized.includes('yellow')
  ) {
    return COLORS.amber;
  }

  if (normalized.includes('green')) {
    return COLORS.green;
  }

  if (normalized.includes('blue')) {
    return COLORS.blue;
  }

  return COLORS.muted;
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
  preview: {
    width: '100%',
    height: 250,
    backgroundColor: COLORS.black,
  },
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
  dot: {
    width: 8,
    height: 8,
    marginTop: 5,
    marginRight: 10,
    borderRadius: 4,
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