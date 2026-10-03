/**
 * Hardware-Inspired Tactile Haptic Feedback Service
 * Uses navigator.vibrate() to simulate physical mechanical switches,
 * rotary encoder detents, spring-loaded buttons, and relay triggers.
 */

class HapticsService {
  /**
   * Check if the Vibration API is supported in current environment
   */
  public isSupported(): boolean {
    return (
      typeof window !== 'undefined' &&
      typeof navigator !== 'undefined' &&
      'vibrate' in navigator &&
      typeof navigator.vibrate === 'function'
    );
  }

  /**
   * Safe wrapper around navigator.vibrate()
   * Prevents crashes in iframes, unactivated user states, or unsupported browsers.
   */
  public vibrate(pattern: number | number[]): boolean {
    if (!this.isSupported()) return false;
    // 没有用户激活（比如脚本合成的事件、页面刚从后台切回）时，Chromium 会拒绝
    // 震动并往控制台打一条 error。先判断，避免噪音。
    const ua = (navigator as unknown as { userActivation?: { hasBeenActive?: boolean } })
      .userActivation;
    if (ua && ua.hasBeenActive === false) return false;
    try {
      return navigator.vibrate(pattern);
    } catch {
      // Browsers may reject if called outside user gesture or due to feature policy
      return false;
    }
  }

  /**
   * Stop any active vibration immediately
   */
  public cancel(): void {
    this.vibrate(0);
  }

  /**
   * Rotary Knob Notch / Detent Tick
   * Simulates the mechanical tooth-click of turning a notched metal dial or potentiometer
   */
  public knobTick(): void {
    this.vibrate(12);
  }

  /**
   * Standard Industrial Tactile Switch Click
   * Solid mechanical travel and spring switch action
   */
  public buttonPress(): void {
    this.vibrate(22);
  }

  /**
   * Primary Red REC Button - Mechanical Latch Engagement
   * Dual-pulse engagement feeling like a heavy spring-loaded record latch clicking in
   */
  public recordStart(): void {
    this.vibrate([32, 20, 16]);
  }

  /**
   * Primary Red REC Button - Spring Eject / Release
   * Distinct snap when the record button springs back up
   */
  public recordStop(): void {
    this.vibrate(26);
  }

  /**
   * AI Synthesis Trigger (Relay Power Surge)
   * Multi-stage escalating pulse simulating high-power electronic relays starting up
   */
  public synthTrigger(): void {
    this.vibrate([25, 30, 45]);
  }

  /**
   * Reset / Tape Eject / Clear State
   * Crisp double-tap physical reset sensation
   */
  public reset(): void {
    this.vibrate([16, 30, 16]);
  }

  /**
   * Micro-Haptic / Soft Tactile Tick
   * For subtle controls: small toggle tabs, drawer open/close, sample tags, navigation pills
   */
  public lightTick(): void {
    this.vibrate(8);
  }

  /**
   * Warning / Blocked Action Buzz
   * Dual buzz pattern for quota limit, missing recording, or error state
   */
  public warning(): void {
    this.vibrate([45, 50, 45]);
  }

  /**
   * Generation / Render Complete Success
   * Celebratory multi-pulse rhythm when an AI song or video is ready
   */
  public success(): void {
    this.vibrate([20, 35, 25, 35, 50]);
  }
}

export const haptics = new HapticsService();
