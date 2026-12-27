// Minimal Cocoa + WKWebView bridge for trackr-desktop on macOS.
#import <Cocoa/Cocoa.h>
#import <WebKit/WebKit.h>
#include <mach-o/dyld.h>
#include <stdint.h>
#include <string.h>

typedef int (*trackr_check_exit_fn)(void *ctx);

static BOOL is_safe_http_url(NSURL *u) {
  if (!u) return NO;
  NSString *scheme = [[u scheme] lowercaseString];
  if (![scheme isEqualToString:@"http"] && ![scheme isEqualToString:@"https"]) {
    return NO;
  }
  return [u host].length > 0;
}

@interface TrackrAppDelegate : NSObject <NSApplicationDelegate, NSWindowDelegate, WKUIDelegate, WKNavigationDelegate
#if defined(__MAC_11_3)
    , WKDownloadDelegate
#endif
>
@property(nonatomic, strong) NSWindow *window;
@property(nonatomic, strong) WKWebView *webView;
@property(nonatomic, assign) trackr_check_exit_fn checkExit;
@property(nonatomic, assign) void *checkCtx;
@property(nonatomic, assign) int exitCode;
@property(nonatomic, strong) NSTimer *watchTimer;
@property(nonatomic, strong) id mouseNavMonitor;
@end

static void post_wakeup_event(void) {
  NSEvent *ev = [NSEvent otherEventWithType:NSEventTypeApplicationDefined
                                   location:NSZeroPoint
                              modifierFlags:0
                                  timestamp:0
                               windowNumber:0
                                    context:nil
                                    subtype:0
                                      data1:0
                                      data2:0];
  if (ev) {
    [NSApp postEvent:ev atStart:YES];
  }
}

@implementation TrackrAppDelegate

- (void)observeValueForKeyPath:(NSString *)keyPath
                      ofObject:(id)object
                        change:(NSDictionary<NSKeyValueChangeKey, id> *)change
                       context:(void *)context {
  (void)change;
  (void)context;
  if ([keyPath isEqualToString:@"title"] && object == self.webView) {
    NSString *title = self.webView.title;
    if (title && title.length > 0) {
      [self.window setTitle:title];
    } else {
      [self.window setTitle:@"Trackr"];
    }
  }
}

- (void)zoomIn:(id)sender {
  (void)sender;
  if (!self.webView) return;
  CGFloat next = MIN(2.5, self.webView.pageZoom + 0.1);
  self.webView.pageZoom = next;
  [[NSUserDefaults standardUserDefaults] setDouble:(double)next forKey:@"TrackrPageZoom"];
}

- (void)zoomOut:(id)sender {
  (void)sender;
  if (!self.webView) return;
  CGFloat next = MAX(0.5, self.webView.pageZoom - 0.1);
  self.webView.pageZoom = next;
  [[NSUserDefaults standardUserDefaults] setDouble:(double)next forKey:@"TrackrPageZoom"];
}

- (void)zoomReset:(id)sender {
  (void)sender;
  if (!self.webView) return;
  self.webView.pageZoom = 1.0;
  [[NSUserDefaults standardUserDefaults] setDouble:1.0 forKey:@"TrackrPageZoom"];
}

- (void)openPreferences:(id)sender {
  (void)sender;
  if (!self.webView) return;
  NSString *js =
      @"window.dispatchEvent(new KeyboardEvent('keydown',{key:',',code:'Comma',metaKey:true,shiftKey:true,bubbles:true,cancelable:true}))";
  [self.webView evaluateJavaScript:js completionHandler:nil];
}

- (void)newNote:(id)sender {
  (void)sender;
  if (!self.webView) return;
  NSString *js =
      @"window.dispatchEvent(new KeyboardEvent('keydown',{key:'n',code:'KeyN',metaKey:true,bubbles:true,cancelable:true}))";
  [self.webView evaluateJavaScript:js completionHandler:nil];
}

- (void)windowWillClose:(NSNotification *)notification {
  (void)notification;
  if (self.mouseNavMonitor) {
    [NSEvent removeMonitor:self.mouseNavMonitor];
    self.mouseNavMonitor = nil;
  }
  @try {
    [self.webView removeObserver:self forKeyPath:@"title"];
  } @catch (__unused NSException *e) {}
  [self.watchTimer invalidate];
  [NSApp stop:nil];
  post_wakeup_event();
}

- (BOOL)applicationShouldTerminateAfterLastWindowClosed:(NSApplication *)sender {
  (void)sender;
  return YES;
}

- (void)pollServer:(NSTimer *)timer {
  (void)timer;
  if (self.checkExit && self.checkExit(self.checkCtx) != 0) {
    self.exitCode = 1;
    [self.watchTimer invalidate];
    [self.window close];
    [NSApp stop:nil];
    post_wakeup_event();
  }
}

// Open target="_blank" / window.open links in the default browser, restricted to
// http:// and https:// schemes (API-BUG-15, API-SEC-19).
- (WKWebView *)webView:(WKWebView *)webView
    createWebViewWithConfiguration:(WKWebViewConfiguration *)configuration
               forNavigationAction:(WKNavigationAction *)navigationAction
                    windowFeatures:(WKWindowFeatures *)windowFeatures {
  (void)webView;
  (void)configuration;
  (void)windowFeatures;
  NSURL *u = navigationAction.request.URL;
  if (is_safe_http_url(u)) {
    [[NSWorkspace sharedWorkspace] openURL:u];
  }
  return nil;
}

- (void)webView:(WKWebView *)webView
    decidePolicyForNavigationAction:(WKNavigationAction *)navigationAction
                    decisionHandler:(void (^)(WKNavigationActionPolicy))decisionHandler {
  (void)webView;
  NSURL *u = navigationAction.request.URL;
  NSString *scheme = [[u scheme] lowercaseString];
#if defined(__MAC_11_3)
  if (@available(macOS 11.3, *)) {
    if (navigationAction.shouldPerformDownload &&
        (is_safe_http_url(u) || [scheme isEqualToString:@"blob"])) {
      decisionHandler(WKNavigationActionPolicyDownload);
      return;
    }
  }
#endif
  if (is_safe_http_url(u) || [scheme isEqualToString:@"about"] || [scheme isEqualToString:@"blob"]) {
    decisionHandler(WKNavigationActionPolicyAllow);
    return;
  }
  decisionHandler(WKNavigationActionPolicyCancel);
}

#if defined(__MAC_11_3)
- (void)webView:(WKWebView *)webView
    decidePolicyForNavigationResponse:(WKNavigationResponse *)navigationResponse
                      decisionHandler:(void (^)(WKNavigationResponsePolicy))decisionHandler {
  (void)webView;
  if (@available(macOS 11.3, *)) {
    if (!navigationResponse.canShowMIMEType) {
      decisionHandler(WKNavigationResponsePolicyDownload);
      return;
    }
    if ([navigationResponse.response isKindOfClass:[NSHTTPURLResponse class]]) {
      NSHTTPURLResponse *httpResp = (NSHTTPURLResponse *)navigationResponse.response;
      NSString *disp = [[httpResp valueForHTTPHeaderField:@"Content-Disposition"] lowercaseString];
      if (disp && [disp containsString:@"attachment"]) {
        decisionHandler(WKNavigationResponsePolicyDownload);
        return;
      }
    }
  }
  decisionHandler(WKNavigationResponsePolicyAllow);
}

- (void)webView:(WKWebView *)webView
    navigationAction:(WKNavigationAction *)navigationAction
    didBecomeDownload:(WKDownload *)download API_AVAILABLE(macos(11.3)) {
  (void)webView;
  (void)navigationAction;
  download.delegate = self;
}

- (void)webView:(WKWebView *)webView
    navigationResponse:(WKNavigationResponse *)navigationResponse
     didBecomeDownload:(WKDownload *)download API_AVAILABLE(macos(11.3)) {
  (void)webView;
  (void)navigationResponse;
  download.delegate = self;
}

- (void)download:(WKDownload *)download
    decideDestinationUsingResponse:(NSURLResponse *)response
                 suggestedFilename:(NSString *)suggestedFilename
                 completionHandler:(void (^)(NSURL * _Nullable destination))completionHandler
    API_AVAILABLE(macos(11.3)) {
  (void)download;
  (void)response;
  NSString *name = (suggestedFilename && suggestedFilename.length > 0) ? suggestedFilename : @"download";
  NSSavePanel *panel = [NSSavePanel savePanel];
  [panel setNameFieldStringValue:name];
  [panel setCanCreateDirectories:YES];
  if (self.window) {
    [panel beginSheetModalForWindow:self.window completionHandler:^(NSModalResponse result) {
      completionHandler(result == NSModalResponseOK ? [panel URL] : nil);
    }];
  } else {
    NSModalResponse result = [panel runModal];
    completionHandler(result == NSModalResponseOK ? [panel URL] : nil);
  }
}
#endif

- (void)webView:(WKWebView *)webView
    runJavaScriptAlertPanelWithMessage:(NSString *)message
                      initiatedByFrame:(WKFrameInfo *)frame
                     completionHandler:(void (^)(void))completionHandler {
  (void)webView;
  (void)frame;
  NSAlert *alert = [[NSAlert alloc] init];
  [alert setMessageText:@"Trackr"];
  [alert setInformativeText:message ? message : @""];
  [alert addButtonWithTitle:@"OK"];
  [alert runModal];
  completionHandler();
}

- (void)webView:(WKWebView *)webView
    runJavaScriptConfirmPanelWithMessage:(NSString *)message
                        initiatedByFrame:(WKFrameInfo *)frame
                       completionHandler:(void (^)(BOOL result))completionHandler {
  (void)webView;
  (void)frame;
  NSAlert *alert = [[NSAlert alloc] init];
  [alert setMessageText:@"Trackr"];
  [alert setInformativeText:message ? message : @""];
  [alert addButtonWithTitle:@"OK"];
  [alert addButtonWithTitle:@"Cancel"];
  NSModalResponse resp = [alert runModal];
  completionHandler(resp == NSAlertFirstButtonReturn);
}

@end

static void setup_main_menu(void) {
  NSMenu *menubar = [[NSMenu alloc] init];

  // Application menu
  NSMenuItem *appItem = [[NSMenuItem alloc] init];
  [menubar addItem:appItem];
  NSMenu *appMenu = [[NSMenu alloc] initWithTitle:@"Trackr"];
  [appMenu addItemWithTitle:@"About Trackr"
                     action:@selector(orderFrontStandardAboutPanel:)
              keyEquivalent:@""];
  [appMenu addItem:[NSMenuItem separatorItem]];
  [appMenu addItemWithTitle:@"Preferences…"
                     action:@selector(openPreferences:)
              keyEquivalent:@","];
  [appMenu addItem:[NSMenuItem separatorItem]];
  [appMenu addItemWithTitle:@"Hide Trackr"
                     action:@selector(hide:)
              keyEquivalent:@"h"];
  NSMenuItem *hideOthers = [appMenu addItemWithTitle:@"Hide Others"
                                              action:@selector(hideOtherApplications:)
                                       keyEquivalent:@"h"];
  [hideOthers setKeyEquivalentModifierMask:(NSEventModifierFlagCommand | NSEventModifierFlagOption)];
  [appMenu addItemWithTitle:@"Show All"
                     action:@selector(unhideAllApplications:)
              keyEquivalent:@""];
  [appMenu addItem:[NSMenuItem separatorItem]];
  [appMenu addItemWithTitle:@"Quit Trackr"
                     action:@selector(terminate:)
              keyEquivalent:@"q"];
  [appItem setSubmenu:appMenu];

  // File menu
  NSMenuItem *fileItem = [[NSMenuItem alloc] init];
  [menubar addItem:fileItem];
  NSMenu *fileMenu = [[NSMenu alloc] initWithTitle:@"File"];
  [fileMenu addItemWithTitle:@"New Note"
                      action:@selector(newNote:)
               keyEquivalent:@"n"];
  [fileMenu addItem:[NSMenuItem separatorItem]];
  // Shift+Cmd+W closes the window so Cmd+W remains free for Trackr's Close Tab shortcut.
  NSMenuItem *closeWindow = [fileMenu addItemWithTitle:@"Close Window"
                                                action:@selector(performClose:)
                                         keyEquivalent:@"w"];
  [closeWindow setKeyEquivalentModifierMask:(NSEventModifierFlagCommand | NSEventModifierFlagShift)];
  [fileItem setSubmenu:fileMenu];

  // Standard Edit menu so Cmd+C / Cmd+V / Cmd+X / Cmd+A / Cmd+Z work inside WKWebView.
  NSMenuItem *editItem = [[NSMenuItem alloc] init];
  [menubar addItem:editItem];
  NSMenu *editMenu = [[NSMenu alloc] initWithTitle:@"Edit"];
  [editMenu addItemWithTitle:@"Undo" action:@selector(undo:) keyEquivalent:@"z"];
  [editMenu addItemWithTitle:@"Redo" action:@selector(redo:) keyEquivalent:@"Z"];
  [editMenu addItem:[NSMenuItem separatorItem]];
  [editMenu addItemWithTitle:@"Cut" action:@selector(cut:) keyEquivalent:@"x"];
  [editMenu addItemWithTitle:@"Copy" action:@selector(copy:) keyEquivalent:@"c"];
  [editMenu addItemWithTitle:@"Paste" action:@selector(paste:) keyEquivalent:@"v"];
  [editMenu addItemWithTitle:@"Select All" action:@selector(selectAll:) keyEquivalent:@"a"];
  [editItem setSubmenu:editMenu];

  // View menu
  NSMenuItem *viewItem = [[NSMenuItem alloc] init];
  [menubar addItem:viewItem];
  NSMenu *viewMenu = [[NSMenu alloc] initWithTitle:@"View"];
  [viewMenu addItemWithTitle:@"Zoom In" action:@selector(zoomIn:) keyEquivalent:@"+"];
  [viewMenu addItemWithTitle:@"Zoom Out" action:@selector(zoomOut:) keyEquivalent:@"-"];
  [viewMenu addItemWithTitle:@"Actual Size" action:@selector(zoomReset:) keyEquivalent:@"0"];
  [viewItem setSubmenu:viewMenu];

  // Window menu (leaves Cmd+M free for Trackr's Move Page shortcut)
  NSMenuItem *windowItem = [[NSMenuItem alloc] init];
  [menubar addItem:windowItem];
  NSMenu *windowMenu = [[NSMenu alloc] initWithTitle:@"Window"];
  [windowMenu addItemWithTitle:@"Minimize"
                        action:@selector(performMiniaturize:)
                 keyEquivalent:@""];
  [windowMenu addItemWithTitle:@"Zoom"
                        action:@selector(performZoom:)
                 keyEquivalent:@""];
  [windowMenu addItem:[NSMenuItem separatorItem]];
  NSMenuItem *fullScreen = [windowMenu addItemWithTitle:@"Enter Full Screen"
                                                 action:@selector(toggleFullScreen:)
                                          keyEquivalent:@"f"];
  [fullScreen setKeyEquivalentModifierMask:(NSEventModifierFlagCommand | NSEventModifierFlagControl)];
  [windowMenu addItem:[NSMenuItem separatorItem]];
  [windowMenu addItemWithTitle:@"Bring All to Front"
                        action:@selector(arrangeInFront:)
                 keyEquivalent:@""];
  [windowItem setSubmenu:windowMenu];
  [NSApp setWindowsMenu:windowMenu];

  [NSApp setMainMenu:menubar];
}

int trackr_macos_self_exe(uint8_t *buf, int cap) {
  if (!buf || cap <= 1) return 0;
  uint32_t size = (uint32_t)cap;
  if (_NSGetExecutablePath((char *)buf, &size) != 0) return 0;
  return (int)strlen((const char *)buf);
}

int trackr_macos_run_window(
    const char *url,
    const char *html,
    int devtools,
    trackr_check_exit_fn check_exit,
    void *ctx) {
  @autoreleasepool {
    [NSApplication sharedApplication];
    [NSApp setActivationPolicy:NSApplicationActivationPolicyRegular];
    setup_main_menu();

    NSRect frame = NSMakeRect(0, 0, 1280, 820);
    NSWindowStyleMask style =
        NSWindowStyleMaskTitled |
        NSWindowStyleMaskClosable |
        NSWindowStyleMaskMiniaturizable |
        NSWindowStyleMaskResizable;
    NSWindow *window = [[NSWindow alloc] initWithContentRect:frame
                                                   styleMask:style
                                                     backing:NSBackingStoreBuffered
                                                       defer:NO];
    [window setTitle:@"Trackr"];
    [window center];
    [window setFrameAutosaveName:@"TrackrMainWindow"];

    WKWebViewConfiguration *cfg = [[WKWebViewConfiguration alloc] init];
    if (devtools) {
      [cfg.preferences setValue:@YES forKey:@"developerExtrasEnabled"];
    }
    WKWebView *view = [[WKWebView alloc] initWithFrame:frame configuration:cfg];
    double savedZoom = [[NSUserDefaults standardUserDefaults] doubleForKey:@"TrackrPageZoom"];
    if (savedZoom >= 0.5 && savedZoom <= 2.5) {
      view.pageZoom = (CGFloat)savedZoom;
    }
    [view setAutoresizingMask:NSViewWidthSizable | NSViewHeightSizable];
    [window setContentView:view];

    TrackrAppDelegate *delegate = [[TrackrAppDelegate alloc] init];
    delegate.window = window;
    delegate.webView = view;
    delegate.checkExit = check_exit;
    delegate.checkCtx = ctx;
    delegate.exitCode = 0;

    [view addObserver:delegate forKeyPath:@"title" options:NSKeyValueObservingOptionNew context:NULL];
    [view setUIDelegate:delegate];
    [view setNavigationDelegate:delegate];
    [window setDelegate:delegate];
    [NSApp setDelegate:delegate];

    // Forward mouse Back/Forward side buttons (button 3 / button 4) to the SPA's history stack
    // instead of WKWebView's native navigation, matching desktop/linux.dyn.
    __weak TrackrAppDelegate *weakDelegate = delegate;
    delegate.mouseNavMonitor = [NSEvent
        addLocalMonitorForEventsMatchingMask:(NSEventMaskOtherMouseDown | NSEventMaskOtherMouseUp)
                                     handler:^NSEvent *(NSEvent *event) {
                                       TrackrAppDelegate *strong = weakDelegate;
                                       if (!strong || !strong.webView || event.window != strong.window) {
                                         return event;
                                       }
                                       NSInteger btn = [event buttonNumber];
                                       if (btn != 3 && btn != 4) return event;
                                       if (event.type == NSEventTypeOtherMouseDown) {
                                         NSString *js = btn == 3
                                             ? @"window.dispatchEvent(new CustomEvent('trackr:mouse-nav',{detail:'back'}))"
                                             : @"window.dispatchEvent(new CustomEvent('trackr:mouse-nav',{detail:'forward'}))";
                                         [strong.webView evaluateJavaScript:js completionHandler:nil];
                                       }
                                       return nil;
                                     }];

    if (html && html[0] != '\0') {
      NSString *s = [NSString stringWithUTF8String:html];
      if (s) {
        [view loadHTMLString:s baseURL:nil];
      }
    } else if (url && url[0] != '\0') {
      NSString *uStr = [NSString stringWithUTF8String:url];
      NSURL *u = uStr ? [NSURL URLWithString:uStr] : nil;
      if (is_safe_http_url(u)) {
        [view loadRequest:[NSURLRequest requestWithURL:u]];
      }
    }

    if (check_exit) {
      delegate.watchTimer = [NSTimer scheduledTimerWithTimeInterval:0.5
                                                             target:delegate
                                                           selector:@selector(pollServer:)
                                                           userInfo:nil
                                                            repeats:YES];
    }

    [window makeKeyAndOrderFront:nil];
    [NSApp activateIgnoringOtherApps:YES];
    [NSApp run];
    return delegate.exitCode;
  }
}
