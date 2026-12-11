// Minimal Cocoa + WKWebView bridge for trackr-desktop on macOS.
#import <Cocoa/Cocoa.h>
#import <WebKit/WebKit.h>
#include <mach-o/dyld.h>
#include <stdint.h>
#include <string.h>

typedef int (*trackr_check_exit_fn)(void *ctx);

@interface TrackrAppDelegate : NSObject <NSApplicationDelegate, NSWindowDelegate>
@property(nonatomic, strong) NSWindow *window;
@property(nonatomic, strong) WKWebView *webView;
@property(nonatomic, assign) trackr_check_exit_fn checkExit;
@property(nonatomic, assign) void *checkCtx;
@property(nonatomic, assign) int exitCode;
@property(nonatomic, strong) NSTimer *watchTimer;
@end

@implementation TrackrAppDelegate

- (void)windowWillClose:(NSNotification *)notification {
  (void)notification;
  [self.watchTimer invalidate];
  [NSApp stop:nil];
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
  }
}

@end

static void setup_main_menu(void) {
  NSMenu *menubar = [[NSMenu alloc] init];
  NSMenuItem *appItem = [[NSMenuItem alloc] init];
  [menubar addItem:appItem];

  NSMenu *appMenu = [[NSMenu alloc] init];
  [appMenu addItemWithTitle:@"Quit Trackr" action:@selector(terminate:) keyEquivalent:@"q"];
  [appItem setSubmenu:appMenu];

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

    WKWebViewConfiguration *cfg = [[WKWebViewConfiguration alloc] init];
    if (devtools) {
      [cfg.preferences setValue:@YES forKey:@"developerExtrasEnabled"];
    }
    WKWebView *view = [[WKWebView alloc] initWithFrame:frame configuration:cfg];
    [view setAutoresizingMask:NSViewWidthSizable | NSViewHeightSizable];
    [window setContentView:view];

    TrackrAppDelegate *delegate = [[TrackrAppDelegate alloc] init];
    delegate.window = window;
    delegate.webView = view;
    delegate.checkExit = check_exit;
    delegate.checkCtx = ctx;
    delegate.exitCode = 0;

    [window setDelegate:delegate];
    [NSApp setDelegate:delegate];

    if (html && html[0] != '\0') {
      NSString *s = [NSString stringWithUTF8String:html];
      [view loadHTMLString:s baseURL:nil];
    } else if (url && url[0] != '\0') {
      NSURL *u = [NSURL URLWithString:[NSString stringWithUTF8String:url]];
      [view loadRequest:[NSURLRequest requestWithURL:u]];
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
