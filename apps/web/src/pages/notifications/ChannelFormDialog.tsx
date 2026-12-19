import { useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import {
  CheckCircle2,
  Loader2,
  Send,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import { NOTIFICATION_EVENTS } from "@bedrock-forge/shared";
import { api } from "@/lib/api-client";
import { toast } from "@/hooks/use-toast";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import {
  ALL_EVENTS,
  EVENT_GROUPS,
  RECOMMENDED_SECURITY_EVENTS,
  getEventLabel,
  type DetectedTelegramChat,
  type NotificationChannel,
} from "./types";

const channelSchema = z
  .object({
    name: z.string().min(1, "Required").max(100),
    type: z.enum(["telegram", "google_chat", "slack", "webhook", "discord"]),
    telegram_bot_token: z.string().max(500).optional().or(z.literal("")),
    telegram_chat_id: z.string().max(100).optional().or(z.literal("")),
    telegram_thread_id: z.string().max(64).optional().or(z.literal("")),
    slack_bot_token: z.string().optional().or(z.literal("")),
    slack_channel_id: z.string().max(100).optional().or(z.literal("")),
    google_chat_webhook_url: z.string().max(2000).optional().or(z.literal("")),
    webhook_url: z.string().max(2000).optional().or(z.literal("")),
    webhook_secret: z.string().max(500).optional().or(z.literal("")),
    events: z.array(z.string()).min(1, "Pick at least one event"),
    active: z.boolean().default(true),
  })
  .superRefine((data, ctx) => {
    if (data.type === "telegram" && !data.telegram_chat_id?.trim()) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["telegram_chat_id"],
        message: "Telegram Chat ID is required",
      });
    }
    if (data.type === "slack" && !data.slack_channel_id) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["slack_channel_id"],
        message: "Slack channel ID is required",
      });
    }
    if (
      (data.type === "webhook" || data.type === "discord") &&
      !data.webhook_url
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["webhook_url"],
        message: "Webhook URL is required",
      });
    }
  });

type ChannelForm = z.infer<typeof channelSchema>;

export function ChannelFormDialog({
  open,
  onOpenChange,
  initial,
  onSuccess,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  initial?: NotificationChannel;
  onSuccess: () => void;
}) {
  const {
    register,
    handleSubmit,
    watch,
    setValue,
    reset,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<ChannelForm>({
    resolver: zodResolver(channelSchema),
    defaultValues: {
      name: initial?.name ?? "",
      type: initial?.type ?? "telegram",
      telegram_bot_token: "",
      telegram_chat_id: initial?.telegram_chat_id ?? "",
      telegram_thread_id: initial?.telegram_thread_id ?? "",
      slack_bot_token: "",
      slack_channel_id: initial?.slack_channel_id ?? "",
      google_chat_webhook_url: "",
      webhook_url: "",
      webhook_secret: "",
      events:
        initial?.events ??
        (RECOMMENDED_SECURITY_EVENTS.length > 0
          ? RECOMMENDED_SECURITY_EVENTS
          : [...NOTIFICATION_EVENTS.security]),
      active: initial?.active ?? true,
    },
  });

  const [verifyingBot, setVerifyingBot] = useState(false);
  const [verifiedBotUsername, setVerifiedBotUsername] = useState<string | null>(
    null,
  );
  const [detectedChats, setDetectedChats] = useState<DetectedTelegramChat[]>(
    [],
  );
  const [testingInlineTelegram, setTestingInlineTelegram] = useState(false);

  const selectedEvents = watch("events");
  const selectedType = watch("type");
  const watchedTgToken = watch("telegram_bot_token") ?? "";
  const watchedTgChatId = watch("telegram_chat_id") ?? "";
  const watchedTgThreadId = watch("telegram_thread_id") ?? "";

  function toggleEvent(ev: string) {
    const cur = selectedEvents ?? [];
    setValue(
      "events",
      cur.includes(ev) ? cur.filter((e) => e !== ev) : [...cur, ev],
      { shouldValidate: true },
    );
  }

  function toggleGroup(groupEvents: readonly string[]) {
    const cur = selectedEvents ?? [];
    const allSelected = groupEvents.every((e) => cur.includes(e));
    if (allSelected) {
      setValue(
        "events",
        cur.filter((e) => !groupEvents.includes(e)),
        { shouldValidate: true },
      );
    } else {
      const merged = Array.from(new Set([...cur, ...groupEvents]));
      setValue("events", merged, { shouldValidate: true });
    }
  }

  function selectAll() {
    setValue("events", ALL_EVENTS, { shouldValidate: true });
  }

  function selectRecommendedSecurity() {
    setValue(
      "events",
      RECOMMENDED_SECURITY_EVENTS.length > 0
        ? RECOMMENDED_SECURITY_EVENTS
        : [...NOTIFICATION_EVENTS.security],
      { shouldValidate: true },
    );
  }

  function selectSecurityOnly() {
    setValue("events", [...NOTIFICATION_EVENTS.security], {
      shouldValidate: true,
    });
  }

  async function handleVerifyTelegramBot() {
    if (!watchedTgToken.trim()) {
      toast({
        title: "Paste your Bot Token first",
        description: "Create or copy a token from @BotFather in Telegram.",
        variant: "destructive",
      });
      return;
    }
    setVerifyingBot(true);
    try {
      const res = await api.post<{
        ok: boolean;
        botUsername?: string;
        detectedChats?: DetectedTelegramChat[];
        message?: string;
        error?: string;
      }>("/notifications/channels/verify-telegram", {
        telegram_bot_token: watchedTgToken.trim(),
      });
      if (!res.ok) {
        toast({
          title: "Bot verification failed",
          description: res.error ?? res.message ?? "Invalid Telegram Bot Token",
          variant: "destructive",
        });
        return;
      }
      setVerifiedBotUsername(res.botUsername ?? "verified");
      const chats = res.detectedChats ?? [];
      setDetectedChats(chats);
      if (chats.length > 0 && !watchedTgChatId.trim()) {
        setValue("telegram_chat_id", chats[0].chatId, { shouldValidate: true });
      }
      toast({
        title: res.botUsername
          ? `Connected to @${res.botUsername}`
          : "Telegram Bot verified",
        description:
          chats.length > 0
            ? `Found ${chats.length} recent chat(s). Select one below or keep your Chat ID.`
            : "Send /start to your bot in Telegram, then click Detect again — or enter Chat ID manually.",
      });
    } catch (err) {
      toast({
        title: "Verification failed",
        description: err instanceof Error ? err.message : "Network error",
        variant: "destructive",
      });
    } finally {
      setVerifyingBot(false);
    }
  }

  async function handleInlineTelegramTest() {
    if (!watchedTgToken.trim() || !watchedTgChatId.trim()) {
      toast({
        title: "Bot Token and Chat ID required",
        description:
          "Enter both Bot Token and Chat ID to send an inline test message.",
        variant: "destructive",
      });
      return;
    }
    setTestingInlineTelegram(true);
    try {
      const res = await api.post<{
        ok: boolean;
        message?: string;
        error?: string;
      }>("/notifications/channels/test-telegram", {
        telegram_bot_token: watchedTgToken.trim(),
        telegram_chat_id: watchedTgChatId.trim(),
        telegram_thread_id: watchedTgThreadId.trim() || undefined,
      });
      if (res.ok) {
        toast({
          title: "Telegram test message delivered!",
          description: "Check your Telegram chat to confirm receipt.",
        });
      } else {
        toast({
          title: "Telegram test failed",
          description: res.error ?? res.message ?? "Delivery failed",
          variant: "destructive",
        });
      }
    } catch (err) {
      toast({
        title: "Telegram test failed",
        description: err instanceof Error ? err.message : "Request failed",
        variant: "destructive",
      });
    } finally {
      setTestingInlineTelegram(false);
    }
  }

  async function onSubmit(data: ChannelForm) {
    try {
      if (
        data.type === "telegram" &&
        !data.telegram_bot_token?.trim() &&
        (!initial || !initial.has_telegram_token || initial.type !== "telegram")
      ) {
        setError("telegram_bot_token", {
          message: "Telegram Bot Token is required",
        });
        return;
      }
      if (
        data.type === "google_chat" &&
        !data.google_chat_webhook_url &&
        (!initial || !initial.has_webhook || initial.type !== "google_chat")
      ) {
        setError("google_chat_webhook_url", {
          message: "Google Chat webhook URL is required",
        });
        return;
      }
      if (
        data.type === "slack" &&
        !data.slack_bot_token &&
        (!initial || !initial.has_token || initial.type !== "slack")
      ) {
        setError("slack_bot_token", {
          message: "Slack bot token is required",
        });
        return;
      }
      if (
        (data.type === "webhook" || data.type === "discord") &&
        !data.webhook_url &&
        (!initial || !initial.has_webhook_url || initial.type !== data.type)
      ) {
        setError("webhook_url", {
          message: "Webhook URL is required",
        });
        return;
      }

      const payload: Record<string, unknown> = {
        name: data.name,
        type: data.type,
        telegram_chat_id: data.telegram_chat_id?.trim() || undefined,
        telegram_thread_id: data.telegram_thread_id?.trim() || undefined,
        slack_channel_id: data.slack_channel_id || undefined,
        google_chat_webhook_url: data.google_chat_webhook_url || undefined,
        webhook_url: data.webhook_url || undefined,
        webhook_secret: data.webhook_secret || undefined,
        events: data.events,
        active: data.active,
      };
      if (data.telegram_bot_token?.trim()) {
        payload["telegram_bot_token"] = data.telegram_bot_token.trim();
      }
      if (data.slack_bot_token) {
        payload["slack_bot_token"] = data.slack_bot_token;
      }

      if (initial) {
        await api.put(`/notifications/channels/${initial.id}`, payload);
        toast({ title: "Channel updated" });
      } else {
        await api.post("/notifications/channels", payload);
        toast({ title: "Channel created" });
      }
      reset();
      onSuccess();
      onOpenChange(false);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Save failed";
      setError("root", { message });
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-xl max-h-[92vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            {initial ? "Edit Alert Channel" : "New Alert Channel"}
          </DialogTitle>
          <DialogDescription className="text-xs">
            Configure delivery destination and subscribed events.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label>Provider *</Label>
              <Select
                value={selectedType}
                onValueChange={(v) =>
                  setValue("type", v as ChannelForm["type"], {
                    shouldValidate: true,
                  })
                }
              >
                <SelectTrigger>
                  <SelectValue placeholder="Select provider" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="telegram">
                    Telegram Bot (Recommended)
                  </SelectItem>
                  <SelectItem value="google_chat">Google Chat</SelectItem>
                  <SelectItem value="slack">Slack</SelectItem>
                  <SelectItem value="discord">Discord</SelectItem>
                  <SelectItem value="webhook">Generic Webhook</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1">
              <Label htmlFor="nc-name">Channel Name *</Label>
              <Input
                id="nc-name"
                {...register("name")}
                placeholder={
                  selectedType === "telegram"
                    ? "Security Telegram Bot"
                    : "Production Alerts"
                }
              />
              {errors.name && (
                <p className="text-xs text-destructive">
                  {errors.name.message}
                </p>
              )}
            </div>
          </div>

          {selectedType === "telegram" && (
            <div className="rounded-xl border border-border/80 bg-muted/20 p-4 space-y-4">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <Label
                    htmlFor="nc-tg-token"
                    className="text-xs font-semibold"
                  >
                    1. Bot Token from @BotFather{" "}
                    {initial?.has_telegram_token
                      ? "(leave blank to keep existing)"
                      : "*"}
                  </Label>
                  {verifiedBotUsername && (
                    <Badge variant="success" className="text-xs gap-1">
                      <CheckCircle2 className="h-3 w-3" />@
                      {verifiedBotUsername}
                    </Badge>
                  )}
                </div>
                <div className="flex gap-2">
                  <Input
                    id="nc-tg-token"
                    type="password"
                    autoComplete="off"
                    {...register("telegram_bot_token")}
                    placeholder="123456789:ABCdefGHIjklMNOpqrsTUVwxyz..."
                    className="font-mono text-xs"
                  />
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="shrink-0 h-9 text-xs"
                    disabled={verifyingBot || !watchedTgToken.trim()}
                    onClick={() => void handleVerifyTelegramBot()}
                  >
                    {verifyingBot ? (
                      <Loader2 className="h-3.5 w-3.5 mr-1 animate-spin" />
                    ) : (
                      <Sparkles className="h-3.5 w-3.5 mr-1" />
                    )}
                    Verify &amp; Detect
                  </Button>
                </div>
                {errors.telegram_bot_token && (
                  <p className="text-xs text-destructive">
                    {errors.telegram_bot_token.message}
                  </p>
                )}
                <p className="text-xs text-muted-foreground">
                  Message <strong>@BotFather</strong> →{" "}
                  <code className="font-mono">/newbot</code>, send{" "}
                  <code className="font-mono">/start</code> to your bot, then
                  click <strong>Verify &amp; Detect</strong>.
                </p>
              </div>

              {detectedChats.length > 0 && (
                <div className="space-y-1.5">
                  <span className="text-xs font-semibold text-muted-foreground block">
                    Detected Recent Chats (click to use)
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {detectedChats.map((chat) => (
                      <button
                        key={chat.chatId}
                        type="button"
                        onClick={() =>
                          setValue("telegram_chat_id", chat.chatId, {
                            shouldValidate: true,
                          })
                        }
                        className={`text-xs px-2.5 py-1 rounded-lg border transition-colors ${
                          watchedTgChatId === chat.chatId
                            ? "bg-primary text-primary-foreground border-primary"
                            : "bg-background border-border hover:bg-muted"
                        }`}
                      >
                        {chat.title}{" "}
                        <span className="opacity-75 font-mono">
                          ({chat.chatId})
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2 space-y-1">
                  <Label
                    htmlFor="nc-tg-chat"
                    className="text-xs font-semibold"
                  >
                    2. Destination Chat ID *
                  </Label>
                  <Input
                    id="nc-tg-chat"
                    {...register("telegram_chat_id")}
                    placeholder="-1001234567890 or 123456789 or @channel"
                    className="font-mono text-xs"
                  />
                  {errors.telegram_chat_id && (
                    <p className="text-xs text-destructive">
                      {errors.telegram_chat_id.message}
                    </p>
                  )}
                </div>

                <div className="space-y-1">
                  <Label
                    htmlFor="nc-tg-thread"
                    className="text-xs font-semibold"
                  >
                    Topic ID (Optional)
                  </Label>
                  <Input
                    id="nc-tg-thread"
                    {...register("telegram_thread_id")}
                    placeholder="e.g. 42"
                    className="font-mono text-xs"
                  />
                </div>
              </div>

              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-2 border-t border-border/60">
                <p className="text-xs text-muted-foreground">
                  Token is encrypted with AES-256-GCM and redacted from logs.
                </p>
                {watchedTgToken.trim() && watchedTgChatId.trim() && (
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    className="h-8 text-xs shrink-0"
                    disabled={testingInlineTelegram}
                    onClick={() => void handleInlineTelegramTest()}
                  >
                    {testingInlineTelegram ? (
                      <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />
                    ) : (
                      <Send className="h-3.5 w-3.5 mr-1.5" />
                    )}
                    Send Test Message
                  </Button>
                )}
              </div>
            </div>
          )}

          {selectedType === "google_chat" && (
            <div className="space-y-1">
              <Label htmlFor="nc-google-chat-webhook">
                Google Chat Webhook URL{" "}
                {initial?.has_webhook ? "(leave blank to keep existing)" : "*"}
              </Label>
              <Input
                id="nc-google-chat-webhook"
                type="password"
                {...register("google_chat_webhook_url")}
                placeholder="https://chat.googleapis.com/v1/spaces/..."
                autoComplete="off"
              />
              {errors.google_chat_webhook_url && (
                <p className="text-xs text-destructive">
                  {errors.google_chat_webhook_url.message}
                </p>
              )}
            </div>
          )}

          {selectedType === "slack" && (
            <>
              <div className="space-y-1">
                <Label htmlFor="nc-token">
                  Bot Token{" "}
                  {initial?.has_token ? "(leave blank to keep existing)" : "*"}
                </Label>
                <Input
                  id="nc-token"
                  type="password"
                  {...register("slack_bot_token")}
                  placeholder="xoxb-••••••••••••••••••••••••"
                  autoComplete="off"
                />
                {errors.slack_bot_token && (
                  <p className="text-xs text-destructive">
                    {errors.slack_bot_token.message}
                  </p>
                )}
              </div>

              <div className="space-y-1">
                <Label htmlFor="nc-channel">Slack Channel ID *</Label>
                <Input
                  id="nc-channel"
                  {...register("slack_channel_id")}
                  placeholder="C0XXXXXXXXX"
                />
                {errors.slack_channel_id && (
                  <p className="text-xs text-destructive">
                    {errors.slack_channel_id.message}
                  </p>
                )}
              </div>
            </>
          )}

          {(selectedType === "webhook" || selectedType === "discord") && (
            <>
              <div className="space-y-1">
                <Label htmlFor="nc-webhook-url">
                  {selectedType === "discord"
                    ? "Discord Webhook URL"
                    : "Webhook URL"}{" "}
                  {initial?.has_webhook_url
                    ? "(leave blank to keep existing)"
                    : "*"}
                </Label>
                <Input
                  id="nc-webhook-url"
                  type="text"
                  {...register("webhook_url")}
                  placeholder={
                    selectedType === "discord"
                      ? "https://discord.com/api/webhooks/..."
                      : "https://your-api.com/webhooks"
                  }
                  autoComplete="off"
                />
                {errors.webhook_url && (
                  <p className="text-xs text-destructive">
                    {errors.webhook_url.message}
                  </p>
                )}
              </div>

              <div className="space-y-1">
                <Label htmlFor="nc-webhook-secret">
                  HMAC Signing Secret (Optional)
                </Label>
                <Input
                  id="nc-webhook-secret"
                  type="password"
                  {...register("webhook_secret")}
                  placeholder="Secret key for X-Forge-Signature header validation"
                  autoComplete="off"
                />
                {errors.webhook_secret && (
                  <p className="text-xs text-destructive">
                    {errors.webhook_secret.message}
                  </p>
                )}
              </div>
            </>
          )}

          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Label className="text-xs font-semibold">
                {selectedType === "telegram" ? "3. " : ""}Alert Events *
              </Label>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={selectRecommendedSecurity}
                  className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
                >
                  <ShieldCheck className="h-3 w-3" />
                  Recommended Security &amp; Uptime
                </button>
                <span className="text-muted-foreground text-xs">·</span>
                <button
                  type="button"
                  onClick={selectSecurityOnly}
                  className="text-xs text-muted-foreground hover:text-foreground underline"
                >
                  Security only
                </button>
                <span className="text-muted-foreground text-xs">·</span>
                <button
                  type="button"
                  onClick={selectAll}
                  className="text-xs text-muted-foreground hover:text-foreground underline"
                >
                  Select all
                </button>
              </div>
            </div>

            <div className="space-y-3 rounded-xl border border-border/70 p-3 max-h-64 overflow-y-auto">
              {Object.entries(EVENT_GROUPS).map(([group, events]) => {
                const allSelected = events.every((e) =>
                  selectedEvents?.includes(e),
                );
                return (
                  <div key={group} className="space-y-1.5">
                    <div className="flex items-center gap-2">
                      <Checkbox
                        id={`nc-group-${group}`}
                        checked={allSelected}
                        onCheckedChange={() => toggleGroup(events)}
                      />
                      <Label
                        htmlFor={`nc-group-${group}`}
                        className="text-xs font-semibold capitalize cursor-pointer"
                      >
                        {group}
                      </Label>
                    </div>
                    <div className="pl-6 grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                      {events.map((ev) => (
                        <div
                          key={ev}
                          className="flex items-center gap-2 min-w-0"
                        >
                          <Checkbox
                            id={`nc-ev-${ev}`}
                            checked={selectedEvents?.includes(ev) ?? false}
                            onCheckedChange={() => toggleEvent(ev)}
                          />
                          <Label
                            htmlFor={`nc-ev-${ev}`}
                            title={ev}
                            className="text-xs text-muted-foreground truncate cursor-pointer hover:text-foreground"
                          >
                            {getEventLabel(ev)}
                          </Label>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
            {errors.events && (
              <p className="text-xs text-destructive">
                {errors.events.message}
              </p>
            )}
          </div>

          <div className="flex items-center gap-3">
            <Switch
              id="nc-active"
              checked={watch("active")}
              onCheckedChange={(v) => setValue("active", v)}
            />
            <Label htmlFor="nc-active">Active</Label>
          </div>

          {errors.root && (
            <p className="text-xs text-destructive" role="alert">
              {errors.root.message}
            </p>
          )}

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={isSubmitting}>
              {isSubmitting ? "Saving…" : initial ? "Update" : "Create"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
