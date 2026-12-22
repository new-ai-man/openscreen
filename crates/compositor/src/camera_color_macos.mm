// Caméra macOS : rampe de conversion BT.709 -> sRGB via ColorSync.
//
// Une caméra AVFoundation livre des codes RGB encodés BT.709 ; l'affichage QuickTime/AVFoundation
// les passe par ColorSync avant de les montrer en sRGB. Sans cette rampe, la preview WebGL et le
// compositeur Metal affichent les codes BT.709 bruts comme du sRGB : ombres et demi-teintes
// décalées par rapport au rendu natif (même correctif qu'Oil Studio, `cameraWorkingRGB`).
//
// La conversion est une courbe par canal : on convertit une rampe neutre de 256 niveaux et le
// shader interpole entre deux entrées. Le résultat ne dépend pas de la machine.

#include <ColorSync/ColorSync.h>
#include <stdbool.h>
#include <stddef.h>

extern "C" bool openscreen_camera_bt709_to_srgb_lut(float *out) {
    if (!out) {
        return false;
    }
    ColorSyncProfileRef src = ColorSyncProfileCreateWithName(kColorSyncITUR709Profile);
    ColorSyncProfileRef dst = ColorSyncProfileCreateWithName(kColorSyncSRGBProfile);
    if (!src || !dst) {
        if (src) CFRelease(src);
        if (dst) CFRelease(dst);
        return false;
    }

    const void *keys[3] = {
        kColorSyncProfile,
        kColorSyncRenderingIntent,
        kColorSyncTransformTag,
    };
    const void *src_vals[3] = {
        src,
        kColorSyncRenderingIntentRelative,
        kColorSyncTransformDeviceToPCS,
    };
    const void *dst_vals[3] = {
        dst,
        kColorSyncRenderingIntentRelative,
        kColorSyncTransformPCSToDevice,
    };
    CFDictionaryRef entries[2] = {
        CFDictionaryCreate(
            kCFAllocatorDefault, keys, src_vals, 3,
            &kCFTypeDictionaryKeyCallBacks, &kCFTypeDictionaryValueCallBacks),
        CFDictionaryCreate(
            kCFAllocatorDefault, keys, dst_vals, 3,
            &kCFTypeDictionaryKeyCallBacks, &kCFTypeDictionaryValueCallBacks),
    };

    bool ok = false;
    if (entries[0] && entries[1]) {
        const void *items[2] = { entries[0], entries[1] };
        CFArrayRef sequence = CFArrayCreate(
            kCFAllocatorDefault, items, 2, &kCFTypeArrayCallBacks);
        ColorSyncTransformRef transform =
            sequence ? ColorSyncTransformCreate(sequence, NULL) : NULL;
        if (transform) {
            float input[256 * 4];
            float output[256 * 4];
            for (int i = 0; i < 256; i++) {
                float v = (float)i / 255.0f;
                input[i * 4] = v;
                input[i * 4 + 1] = v;
                input[i * 4 + 2] = v;
                input[i * 4 + 3] = 1.0f;
            }
            // RGBA float (alpha ignorée) : un pixel par entrée, 4 flottants = 16 octets.
            // `kColorSyncAlphaNone` ne convient pas ici : avec 256 pixels, ColorSync cessait
            // d'écrire au-delà de ~192 entrées.
            ColorSyncDataLayout layout =
                (ColorSyncDataLayout)(kColorSyncAlphaNoneSkipLast | kColorSyncByteOrder32Big);
            ok = ColorSyncTransformConvert(
                transform, 256, 1, output, kColorSync32BitFloat, layout, 256 * 4 * 4,
                input, kColorSync32BitFloat, layout, 256 * 4 * 4, NULL);
            if (ok) {
                for (int i = 0; i < 256; i++) {
                    float v = output[i * 4];
                    out[i] = v < 0.0f ? 0.0f : (v > 1.0f ? 1.0f : v);
                }
            }
            CFRelease(transform);
        }
        if (sequence) {
            CFRelease(sequence);
        }
    }
    if (entries[0]) CFRelease(entries[0]);
    if (entries[1]) CFRelease(entries[1]);
    CFRelease(src);
    CFRelease(dst);
    return ok;
}
