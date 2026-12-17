// macOS Vision face tracking for the virtual camera avatar.
//
// The compositor decodes the camera as a CVPixelBuffer; Vision reads that buffer directly
// (no copy to a bitmap), returns the face bounding box, head pose, eye openness and mouth
// opening. `os_face_detect` is called from `compositor_macos.rs` at a throttled rate and
// the result is smoothed on the Rust side.

#import <Foundation/Foundation.h>
#import <Vision/Vision.h>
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
} OsFaceState;

int32_t os_face_detect(void *pixel_buffer, OsFaceState *out);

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

            VNFaceLandmarks2D *lm = best.landmarks;
            if (lm != nil) {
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
