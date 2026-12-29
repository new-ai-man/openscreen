#import <AVFoundation/AVFoundation.h>
#import <Foundation/Foundation.h>
#include <dlfcn.h>
#include <node_api.h>

// Objective-C N-API bridge for the macOS system video-effects and microphone-mode
// controls (Control Center > Video Effects: Center Stage, Portrait, Studio Light,
// Edge Light, Reactions, Background Replacement; and Mic Mode: Voice Isolation).
//
// `showVideoEffectsUI()` calls +[AVCaptureDevice showSystemUserInterface:
// AVCaptureSystemUserInterfaceVideoEffects] (macOS 12+). It is non-blocking
// and must be invoked from the app's main process so the panel belongs to the
// same process/bundle that Chromium's AVFoundation capture runs in.
//
// `applyVideoEffectsState()` enables/disables the app's own defaults:
//   - Center Stage uses AVFoundation's public class property API (macOS 12.3+,
//     cooperative control mode so the user can still change it in Control Center).
//   - Portrait (background blur) and Voice Isolation are not exposed with public
//     setters on macOS; the per-bundle Control Center module functions in
//     AVFoundation are resolved lazily and keep the user in control because the
//     values remain editable in Control Center.
//
// `getVideoEffectsState()` reads the current per-bundle state flags.

static bool ReadBool(napi_env env, napi_value value) {
	bool result = false;
	napi_get_value_bool(env, value, &result);
	return result;
}

static void SetBool(napi_env env, napi_value object, const char *name, bool value) {
	napi_value js_value;
	napi_get_boolean(env, value, &js_value);
	napi_set_named_property(env, object, name, js_value);
}

static bool ReadPropertyBool(napi_env env, napi_value object, const char *name, bool fallback) {
	bool has = false;
	if (napi_has_named_property(env, object, name, &has) != napi_ok || !has) return fallback;
	napi_value value;
	if (napi_get_named_property(env, object, name, &value) != napi_ok) return fallback;
	napi_valuetype type;
	if (napi_typeof(env, value, &type) != napi_ok || type != napi_boolean) return fallback;
	return ReadBool(env, value);
}

static NSString *CurrentBundleID(void) {
	NSString *bundleID = [[NSBundle mainBundle] bundleIdentifier];
	return bundleID ?: @"com.etiennelescot.openscreen";
}

static napi_value ShowVideoEffectsUI(napi_env env, napi_callback_info info) {
	bool shown = false;

	if (@available(macOS 12.0, *)) {
		@try {
			if ([AVCaptureDevice respondsToSelector:@selector(showSystemUserInterface:)]) {
				void (^present)(void) = ^{
					[AVCaptureDevice
					    showSystemUserInterface:AVCaptureSystemUserInterfaceVideoEffects];
				};
				if ([NSThread isMainThread]) {
					present();
				} else {
					dispatch_async(dispatch_get_main_queue(), present);
				}
				shown = true;
			}
		} @catch (NSException *exception) {
			NSLog(@"[video-effects] showSystemUserInterface failed: %@", exception);
			shown = false;
		}
	}

	napi_value result;
	napi_get_boolean(env, shown, &result);
	return result;
}

static bool ApplyCenterStage(bool enabled) {
	if (@available(macOS 12.3, *)) {
		@try {
			[AVCaptureDevice setCenterStageControlMode:AVCaptureCenterStageControlModeCooperative];
			[AVCaptureDevice setCenterStageEnabled:enabled];
			return true;
		} @catch (NSException *exception) {
			NSLog(@"[video-effects] center stage update failed: %@", exception);
		}
	}
	return false;
}

static bool ApplyPortraitEffect(bool enabled) {
	// "BackgroundBlur" is the Control Center effect id behind the Portrait video effect.
	typedef void (*SetEffectEnabledFn)(NSString *, BOOL, NSString *);
	SetEffectEnabledFn setEnabled =
	    (SetEffectEnabledFn)dlsym(RTLD_DEFAULT, "AVControlCenterVideoEffectsModuleSetEffectEnabledForBundleID");
	if (!setEnabled) return false;
	@try {
		setEnabled(@"AVControlCenterVideoEffectBackgroundBlur", enabled, CurrentBundleID());
		return true;
	} @catch (NSException *exception) {
		NSLog(@"[video-effects] portrait update failed: %@", exception);
	}
	return false;
}

static bool ApplyVoiceIsolation(bool enabled) {
	// AVCaptureMicrophoneMode: 0 = Standard, 1 = Wide Spectrum, 2 = Voice Isolation.
	typedef void (*SetMicrophoneModeFn)(int, NSString *);
	SetMicrophoneModeFn setMode = (SetMicrophoneModeFn)dlsym(
	    RTLD_DEFAULT, "AVControlCenterMicrophoneModesModuleSetMicrophoneModeForBundleID");
	if (!setMode) return false;
	@try {
		setMode(enabled ? 2 : 0, CurrentBundleID());
		return true;
	} @catch (NSException *exception) {
		// A bundle that does not advertise the requested mode (Electron's dev bundle
		// rejects Voice Isolation) is expected here: the system keeps its own setting.
		(void)exception;
	}
	return false;
}

static int ReadPortraitEffectEnabled(void) {
	typedef bool (*GetEffectEnabledFn)(NSString *, NSString *);
	GetEffectEnabledFn getEnabled = (GetEffectEnabledFn)dlsym(
	    RTLD_DEFAULT, "AVControlCenterVideoEffectsModuleIsEffectEnabledForBundleID");
	if (!getEnabled) return -1;
	@try {
		return getEnabled(@"AVControlCenterVideoEffectBackgroundBlur", CurrentBundleID()) ? 1 : 0;
	} @catch (NSException *exception) {
		NSLog(@"[video-effects] portrait state read failed: %@", exception);
	}
	return -1;
}

static int ReadMicrophoneMode(void) {
	typedef int (*GetMicrophoneModeFn)(NSString *);
	GetMicrophoneModeFn getMode = (GetMicrophoneModeFn)dlsym(
	    RTLD_DEFAULT, "AVControlCenterMicrophoneModesModuleGetMicrophoneModeForBundleID");
	if (!getMode) return -1;
	@try {
		return getMode(CurrentBundleID());
	} @catch (NSException *exception) {
		NSLog(@"[video-effects] microphone mode read failed: %@", exception);
	}
	return -1;
}

static napi_value ApplyVideoEffectsState(napi_env env, napi_callback_info info) {
	size_t argc = 1;
	napi_value argv[1];
	napi_get_cb_info(env, info, &argc, argv, NULL, NULL);

	bool centerStage = false;
	bool portrait = false;
	bool voiceIsolation = false;
	if (argc >= 1) {
		napi_valuetype type;
		if (napi_typeof(env, argv[0], &type) == napi_ok && type == napi_object) {
			centerStage = ReadPropertyBool(env, argv[0], "centerStageEnabled", false);
			portrait = ReadPropertyBool(env, argv[0], "portraitEffectEnabled", false);
			voiceIsolation = ReadPropertyBool(env, argv[0], "voiceIsolationEnabled", false);
		}
	}

	napi_value result;
	napi_create_object(env, &result);
	if (@available(macOS 12.0, *)) {
		SetBool(env, result, "centerStageApplied", ApplyCenterStage(centerStage));
		SetBool(env, result, "portraitApplied", ApplyPortraitEffect(portrait));
		SetBool(env, result, "voiceIsolationApplied", ApplyVoiceIsolation(voiceIsolation));
	} else {
		SetBool(env, result, "centerStageApplied", false);
		SetBool(env, result, "portraitApplied", false);
		SetBool(env, result, "voiceIsolationApplied", false);
	}
	return result;
}

static napi_value GetVideoEffectsState(napi_env env, napi_callback_info info) {
	napi_value result;
	napi_get_null(env, &result);

	if (@available(macOS 12.0, *)) {
		@try {
			napi_create_object(env, &result);

			SetBool(env, result, "centerStageEnabled",
			        [AVCaptureDevice isCenterStageEnabled]);
			int portraitEnabled = ReadPortraitEffectEnabled();
			SetBool(env, result, "portraitEffectEnabled",
			        portraitEnabled >= 0 ? portraitEnabled == 1
			                              : [AVCaptureDevice isPortraitEffectEnabled]);
			int microphoneMode = ReadMicrophoneMode();
			if (microphoneMode >= 0) {
				napi_value mode;
				napi_create_int32(env, microphoneMode, &mode);
				napi_set_named_property(env, result, "microphoneMode", mode);
				SetBool(env, result, "voiceIsolationEnabled", microphoneMode == 2);
			}
			if (@available(macOS 14.0, *)) {
				SetBool(env, result, "reactionEffectsEnabled",
				        [AVCaptureDevice reactionEffectsEnabled]);
				SetBool(env, result, "reactionEffectGesturesEnabled",
				        [AVCaptureDevice reactionEffectGesturesEnabled]);
			}
			if (@available(macOS 13.0, *)) {
				SetBool(env, result, "studioLightEnabled",
				        [AVCaptureDevice isStudioLightEnabled]);
			}
			if (@available(macOS 15.0, *)) {
				SetBool(env, result, "backgroundReplacementEnabled",
				        [AVCaptureDevice isBackgroundReplacementEnabled]);
			}
#if __MAC_OS_X_VERSION_MAX_ALLOWED >= 260200
			if (@available(macOS 26.2, *)) {
				SetBool(env, result, "edgeLightEnabled",
				        [AVCaptureDevice isEdgeLightEnabled]);
			}
#endif
		} @catch (NSException *exception) {
			NSLog(@"[video-effects] reading effect state failed: %@", exception);
			napi_get_null(env, &result);
		}
	}

	return result;
}

NAPI_MODULE_INIT() {
	napi_value show_fn;
	napi_value state_fn;
	napi_value apply_fn;

	napi_create_function(env, "showVideoEffectsUI", NAPI_AUTO_LENGTH,
	                     ShowVideoEffectsUI, NULL, &show_fn);
	napi_set_named_property(env, exports, "showVideoEffectsUI", show_fn);

	napi_create_function(env, "getVideoEffectsState", NAPI_AUTO_LENGTH,
	                     GetVideoEffectsState, NULL, &state_fn);
	napi_set_named_property(env, exports, "getVideoEffectsState", state_fn);

	napi_create_function(env, "applyVideoEffectsState", NAPI_AUTO_LENGTH,
	                     ApplyVideoEffectsState, NULL, &apply_fn);
	napi_set_named_property(env, exports, "applyVideoEffectsState", apply_fn);

	return exports;
}
