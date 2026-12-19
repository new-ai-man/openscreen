// macOS Vision face tracking for the virtual camera avatar.
//
// The compositor decodes the camera as a CVPixelBuffer; Vision reads that buffer directly
// (no copy to a bitmap), returns the face bounding box, head pose, eye openness and mouth
// opening. `os_face_detect` is called from `compositor_macos.rs` at a throttled rate and
// the result is smoothed on the Rust side.

#import <Foundation/Foundation.h>
#import <Vision/Vision.h>
#import <CoreVideo/CoreVideo.h>
#include <math.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

typedef struct OsFaceState {
    int32_t found;
    float x;
    float y;
    float w;
    float h;
    float roll;  // radians, positive = counter-clockwise
    float yaw;   // radians, positive = counter-clockwise (towards the subject's left)
    float pitch; // radians, positive = nodding down
    float left_eye_closed;
    float right_eye_closed;
    float mouth_open;
    float smile;
    // Face / eye / mouth boxes in raw frame uv, origin top-left: [x0, y0, x1, y1].
    // Beauty uses these to place slimming and protect eye/lip detail.
    float face[4];
    float left_eye[4];
    float right_eye[4];
    float mouth[4];
    int32_t contour_count;
    float contour[48]; // up to 24 jaw/cheek contour points, raw uv top-left
} OsFaceState;

int32_t os_face_detect(void *pixel_buffer, OsFaceState *out);

// Vision person segmentation mask (1 byte per pixel, 255 = subject) written to `out`
// at `out_w` x `out_h`. `pixel_buffer` is the camera CVPixelBuffer (NV12).
int32_t os_person_mask(void *pixel_buffer, uint8_t *out, int32_t out_w, int32_t out_h);
// Same from an RGBA8 bitmap, for the browser-side live previews.
int32_t os_person_mask_rgba(const uint8_t *rgba, int32_t width, int32_t height,
                            uint8_t *out, int32_t out_w, int32_t out_h);
int32_t os_face_boxes_rgba(const uint8_t *rgba, int32_t width, int32_t height,
                           float *out, int32_t capacity);

#ifdef __cplusplus
}
#endif

static float clampf(float v, float lo, float hi) {
    return v < lo ? lo : (v > hi ? hi : v);
}

// Eye aspect ratio from a closed landmark contour: farthest pair of points is the corner
// span, the largest perpendicular distance is the eyelid opening. Independent of the
// contour's winding and point order.
static float eyeOpenness(VNFaceLandmarkRegion2D *region, CGSize size) {
    if (region == nil || region.pointCount < 2) return 1.0f;
    const CGPoint *pts = [region pointsInImageOfSize:size];
    NSUInteger n = region.pointCount;
    float best = 0.0f;
    int ai = 0, bi = 1;
    for (NSUInteger i = 0; i < n; i++) {
        for (NSUInteger j = i + 1; j < n; j++) {
            float dx = (float)(pts[j].x - pts[i].x);
            float dy = (float)(pts[j].y - pts[i].y);
            float d = dx * dx + dy * dy;
            if (d > best) {
                best = d;
                ai = (int)i;
                bi = (int)j;
            }
        }
    }
    if (best < 1e-3f) return 1.0f;
    float span = sqrtf(best);
    float nx = -(float)(pts[bi].y - pts[ai].y) / span;
    float ny = (float)(pts[bi].x - pts[ai].x) / span;
    float pmin = 1e9f, pmax = -1e9f;
    for (NSUInteger i = 0; i < n; i++) {
        float p = (float)(pts[i].x - pts[ai].x) * nx + (float)(pts[i].y - pts[ai].y) * ny;
        if (p < pmin) pmin = p;
        if (p > pmax) pmax = p;
    }
    return (pmax - pmin) / span;
}

static void contourSize(VNFaceLandmarkRegion2D *region, CGSize size, float *outW, float *outH) {
    *outW = 0.0f;
    *outH = 0.0f;
    if (region == nil || region.pointCount < 2) return;
    const CGPoint *pts = [region pointsInImageOfSize:size];
    float minx = 1e9f, maxx = -1e9f, miny = 1e9f, maxy = -1e9f;
    for (NSUInteger i = 0; i < region.pointCount; i++) {
        float x = (float)pts[i].x, y = (float)pts[i].y;
        if (x < minx) minx = x;
        if (x > maxx) maxx = x;
        if (y < miny) miny = y;
        if (y > maxy) maxy = y;
    }
    *outW = maxx - minx;
    *outH = maxy - miny;
}


static void regionBoxTopLeft(VNFaceLandmarkRegion2D *region, CGSize size, float *out4) {
    out4[0] = out4[1] = out4[2] = out4[3] = 0.0f;
    if (region == nil || region.pointCount < 1 || size.width < 1 || size.height < 1) return;
    const CGPoint *pts = [region pointsInImageOfSize:size];
    float minx = 1e9f, maxx = -1e9f, miny = 1e9f, maxy = -1e9f;
    for (NSUInteger i = 0; i < region.pointCount; i++) {
        float x = (float)(pts[i].x / size.width);
        float y = (float)(pts[i].y / size.height);
        if (x < minx) minx = x;
        if (x > maxx) maxx = x;
        if (y < miny) miny = y;
        if (y > maxy) maxy = y;
    }
    out4[0] = clampf(minx, 0.0f, 1.0f);
    out4[1] = clampf(1.0f - maxy, 0.0f, 1.0f);
    out4[2] = clampf(maxx, 0.0f, 1.0f);
    out4[3] = clampf(1.0f - miny, 0.0f, 1.0f);
}

int32_t os_face_detect(void *pixel_buffer, OsFaceState *out) {
    if (out == NULL) return 0;
    memset(out, 0, sizeof(*out));
    if (pixel_buffer == NULL) return 0;
    if (@available(macOS 12.0, *)) {
        CVPixelBufferRef pb = (CVPixelBufferRef)pixel_buffer;
        CGSize imageSize = CGSizeMake((CGFloat)CVPixelBufferGetWidth(pb),
                                      (CGFloat)CVPixelBufferGetHeight(pb));
        if (imageSize.width < 2 || imageSize.height < 2) return 0;

        @autoreleasepool {
            VNDetectFaceLandmarksRequest *request = [[VNDetectFaceLandmarksRequest alloc] init];
            VNImageRequestHandler *handler =
                [[VNImageRequestHandler alloc] initWithCVPixelBuffer:pb
                                                         orientation:kCGImagePropertyOrientationUp
                                                             options:@{}];
            NSError *error = nil;
            if (![handler performRequests:@[ request ] error:&error] || error != nil) {
                return 0;
            }
            VNFaceObservation *best = nil;
            CGFloat bestArea = 0.0;
            for (VNFaceObservation *obs in request.results) {
                CGRect bb = obs.boundingBox;
                CGFloat area = bb.size.width * bb.size.height;
                if (area > bestArea) {
                    bestArea = area;
                    best = obs;
                }
            }
            if (best == nil) return 0;

            CGRect bb = best.boundingBox;
            out->found = 1;
            out->x = (float)bb.origin.x;
            out->y = (float)bb.origin.y;
            out->w = (float)bb.size.width;
            out->h = (float)bb.size.height;
            out->roll = best.roll ? best.roll.floatValue : 0.0f;
            out->yaw = best.yaw ? best.yaw.floatValue : 0.0f;
            out->pitch = best.pitch ? best.pitch.floatValue : 0.0f;

            out->contour_count = 0;
            VNFaceLandmarks2D *lmInit = best.landmarks;
            if (lmInit != nil && lmInit.faceContour != nil && lmInit.faceContour.pointCount > 0) {
                const CGPoint *cpts = [lmInit.faceContour pointsInImageOfSize:imageSize];
                NSUInteger cn = lmInit.faceContour.pointCount;
                NSUInteger outN = cn > 24 ? 24 : cn;
                for (NSUInteger i = 0; i < outN; i++) {
                    NSUInteger srcI = cn > 24 ? (i * cn) / 24 : i;
                    float u = clampf((float)(cpts[srcI].x / imageSize.width), 0.0f, 1.0f);
                    float v = clampf((float)(1.0f - cpts[srcI].y / imageSize.height), 0.0f, 1.0f);
                    out->contour[i * 2] = u;
                    out->contour[i * 2 + 1] = v;
                }
                out->contour_count = (int32_t)outN;
            }
            out->face[0] = (float)bb.origin.x;
            out->face[1] = (float)(1.0 - (bb.origin.y + bb.size.height));
            out->face[2] = (float)(bb.origin.x + bb.size.width);
            out->face[3] = (float)(1.0 - bb.origin.y);

            VNFaceLandmarks2D *lm = best.landmarks;
            if (lm != nil) {
                regionBoxTopLeft(lm.leftEye, imageSize, out->left_eye);
                regionBoxTopLeft(lm.rightEye, imageSize, out->right_eye);
                regionBoxTopLeft(lm.outerLips, imageSize, out->mouth);
                float leftOpen = eyeOpenness(lm.leftEye, imageSize);
                float rightOpen = eyeOpenness(lm.rightEye, imageSize);
                // Open eye aspect ratio is ~0.28..0.42; closed ~0.05..0.12.
                out->left_eye_closed = 1.0f - clampf((leftOpen - 0.09f) / (0.25f - 0.09f), 0.0f, 1.0f);
                out->right_eye_closed = 1.0f - clampf((rightOpen - 0.09f) / (0.25f - 0.09f), 0.0f, 1.0f);

                float lipW = 0.0f, lipH = 0.0f;
                contourSize(lm.outerLips, imageSize, &lipW, &lipH);
                if (lipW > 1.0f) {
                    float ratio = lipH / lipW;
                    // Closed lips outer contour ~0.12..0.20 of mouth width; wide open ~0.5+.
                    out->mouth_open = clampf((ratio - 0.17f) / (0.45f - 0.17f), 0.0f, 1.0f);
                    // Smile: mouth width grows from ~0.36 to ~0.52 of face width.
                    float faceW = (float)CGRectGetWidth(bb) * (float)imageSize.width;
                    if (faceW > 1.0f) {
                        out->smile = clampf((lipW / faceW - 0.36f) / (0.52f - 0.36f), 0.0f, 1.0f);
                    }
                }
            }
        }
        return out->found;
    }
    return 0;
}


// ---- Vision person segmentation (macOS 12+) --------------------------------

static int32_t os_person_mask_impl(CVPixelBufferRef pb, uint8_t *out, int32_t out_w, int32_t out_h) {
    if (pb == NULL || out == NULL || out_w <= 0 || out_h <= 0) return 0;
    if (@available(macOS 12.0, *)) {
        @autoreleasepool {
            VNGeneratePersonSegmentationRequest *request =
                [[VNGeneratePersonSegmentationRequest alloc] init];
            request.qualityLevel = VNGeneratePersonSegmentationRequestQualityLevelBalanced;
            request.outputPixelFormat = kCVPixelFormatType_OneComponent8;
            VNImageRequestHandler *handler =
                [[VNImageRequestHandler alloc] initWithCVPixelBuffer:pb
                                                         orientation:kCGImagePropertyOrientationUp
                                                             options:@{}];
            NSError *error = nil;
            if (![handler performRequests:@[ request ] error:&error] || error != nil) return 0;
            VNPixelBufferObservation *obs = request.results.firstObject;
            if (obs == nil) return 0;
            CVPixelBufferRef mask = obs.pixelBuffer;
            if (mask == NULL) return 0;
            if (CVPixelBufferLockBaseAddress(mask, kCVPixelBufferLock_ReadOnly) != kCVReturnSuccess) {
                return 0;
            }
            const uint8_t *src = (const uint8_t *)CVPixelBufferGetBaseAddress(mask);
            size_t mw = CVPixelBufferGetWidth(mask);
            size_t mh = CVPixelBufferGetHeight(mask);
            size_t stride = CVPixelBufferGetBytesPerRow(mask);
            if (src == NULL || mw < 1 || mh < 1) {
                CVPixelBufferUnlockBaseAddress(mask, kCVPixelBufferLock_ReadOnly);
                return 0;
            }
            // Vision's OneComponent8 matte is normally 0..255, but some OS builds emit
            // normalised 0/1 bytes; detect that and scale so the shader sees 0..1 either way.
            uint8_t max_raw = 0;
            for (size_t yy = 0; yy < mh; yy++) {
                const uint8_t *row = src + yy * stride;
                for (size_t xx = 0; xx < mw; xx++) {
                    if (row[xx] > max_raw) max_raw = row[xx];
                }
            }
            float value_scale = (max_raw > 0 && max_raw <= 1) ? 255.0f : 1.0f;
            for (int32_t y = 0; y < out_h; y++) {
                float fy = ((float)y + 0.5f) * (float)mh / (float)out_h - 0.5f;
                if (fy < 0.0f) fy = 0.0f;
                if (fy > (float)(mh - 1)) fy = (float)(mh - 1);
                int32_t y0 = (int32_t)fy;
                int32_t y1 = y0 + 1 < (int32_t)mh ? y0 + 1 : y0;
                float wy = fy - (float)y0;
                for (int32_t x = 0; x < out_w; x++) {
                    float fx = ((float)x + 0.5f) * (float)mw / (float)out_w - 0.5f;
                    if (fx < 0.0f) fx = 0.0f;
                    if (fx > (float)(mw - 1)) fx = (float)(mw - 1);
                    int32_t x0 = (int32_t)fx;
                    int32_t x1 = x0 + 1 < (int32_t)mw ? x0 + 1 : x0;
                    float wx = fx - (float)x0;
                    float v00 = (float)src[y0 * stride + x0];
                    float v10 = (float)src[y0 * stride + x1];
                    float v01 = (float)src[y1 * stride + x0];
                    float v11 = (float)src[y1 * stride + x1];
                    float top = v00 + (v10 - v00) * wx;
                    float bot = v01 + (v11 - v01) * wx;
                    float v = (top + (bot - top) * wy) * value_scale;
                    out[y * out_w + x] = (uint8_t)clampf(v, 0.0f, 255.0f);
                }
            }
            CVPixelBufferUnlockBaseAddress(mask, kCVPixelBufferLock_ReadOnly);
            return 1;
        }
    }
    return 0;
}

int32_t os_person_mask(void *pixel_buffer, uint8_t *out, int32_t out_w, int32_t out_h) {
    if (pixel_buffer == NULL) return 0;
    return os_person_mask_impl((CVPixelBufferRef)pixel_buffer, out, out_w, out_h);
}

int32_t os_person_mask_rgba(const uint8_t *rgba, int32_t width, int32_t height,
                            uint8_t *out, int32_t out_w, int32_t out_h) {
    if (rgba == NULL || out == NULL || width <= 0 || height <= 0) return 0;
    NSDictionary *attrs = @{ (id)kCVPixelBufferIOSurfacePropertiesKey : @{} };
    CVPixelBufferRef pb = NULL;
    CVReturn res = CVPixelBufferCreate(kCFAllocatorDefault, width, height,
                                       kCVPixelFormatType_32BGRA,
                                       (__bridge CFDictionaryRef)attrs, &pb);
    if (res != kCVReturnSuccess || pb == NULL) return 0;
    if (CVPixelBufferLockBaseAddress(pb, 0) != kCVReturnSuccess) {
        CVPixelBufferRelease(pb);
        return 0;
    }
    uint8_t *dst = (uint8_t *)CVPixelBufferGetBaseAddress(pb);
    size_t stride = CVPixelBufferGetBytesPerRow(pb);
    for (int32_t y = 0; y < height; y++) {
        const uint8_t *s = rgba + (size_t)y * (size_t)width * 4;
        uint8_t *d = dst + (size_t)y * stride;
        for (int32_t x = 0; x < width; x++) {
            d[x * 4 + 0] = s[x * 4 + 2];
            d[x * 4 + 1] = s[x * 4 + 1];
            d[x * 4 + 2] = s[x * 4 + 0];
            d[x * 4 + 3] = s[x * 4 + 3];
        }
    }
    CVPixelBufferUnlockBaseAddress(pb, 0);
    int32_t ok = os_person_mask_impl(pb, out, out_w, out_h);
    CVPixelBufferRelease(pb);
    return ok;
}


// ---- Face boxes/contour from an RGBA8 bitmap for the renderer live previews -----
// Layout (floats): face[4], left_eye[4], right_eye[4], mouth[4], contour_count,
// contour[48] (24 points, uv top-left); with capacity >= 71 also roll, yaw, pitch,
// blink, mouth_open, smile at 65..70 (radians/ratios). Returns 1 when found.
int32_t os_face_boxes_rgba(const uint8_t *rgba, int32_t width, int32_t height,
                           float *out, int32_t capacity) {
    if (rgba == NULL || out == NULL || capacity < 65 || width <= 0 || height <= 0) return 0;
    @autoreleasepool {
    NSDictionary *attrs = @{ (id)kCVPixelBufferIOSurfacePropertiesKey : @{} };
    CVPixelBufferRef pb = NULL;
    CVReturn res = CVPixelBufferCreate(kCFAllocatorDefault, width, height,
                                       kCVPixelFormatType_32BGRA,
                                       (__bridge CFDictionaryRef)attrs, &pb);
    if (res != kCVReturnSuccess || pb == NULL) return 0;
    if (CVPixelBufferLockBaseAddress(pb, 0) != kCVReturnSuccess) {
        CVPixelBufferRelease(pb);
        return 0;
    }
    uint8_t *dst = (uint8_t *)CVPixelBufferGetBaseAddress(pb);
    size_t stride = CVPixelBufferGetBytesPerRow(pb);
    for (int32_t y = 0; y < height; y++) {
        const uint8_t *s = rgba + (size_t)y * (size_t)width * 4;
        uint8_t *d = dst + (size_t)y * stride;
        for (int32_t x = 0; x < width; x++) {
            d[x * 4 + 0] = s[x * 4 + 2];
            d[x * 4 + 1] = s[x * 4 + 1];
            d[x * 4 + 2] = s[x * 4 + 0];
            d[x * 4 + 3] = s[x * 4 + 3];
        }
    }
    CVPixelBufferUnlockBaseAddress(pb, 0);
    OsFaceState st;
    memset(&st, 0, sizeof(st));
    int32_t found = os_face_detect(pb, &st);
    CVPixelBufferRelease(pb);
    if (!found) return 0;
    for (int i = 0; i < 4; i++) {
        out[i] = st.face[i];
        out[4 + i] = st.left_eye[i];
        out[8 + i] = st.right_eye[i];
        out[12 + i] = st.mouth[i];
    }
    int32_t n = st.contour_count;
    if (n < 0) n = 0;
    if (n > 24) n = 24;
    out[16] = (float)n;
    for (int i = 0; i < 48; i++) out[17 + i] = i < n * 2 ? st.contour[i] : 0.0f;
    if (capacity >= 71) {
        float blink = 0.5f * (st.left_eye_closed + st.right_eye_closed);
        if (blink < 0.0f) blink = 0.0f;
        if (blink > 1.0f) blink = 1.0f;
        float mouth = st.mouth_open < 0.0f ? 0.0f : (st.mouth_open > 1.0f ? 1.0f : st.mouth_open);
        float smile = st.smile < 0.0f ? 0.0f : (st.smile > 1.0f ? 1.0f : st.smile);
        out[65] = st.roll;
        out[66] = st.yaw;
        out[67] = st.pitch;
        out[68] = blink;
        out[69] = mouth;
        out[70] = smile;
    }
    return 1;
    }
}
