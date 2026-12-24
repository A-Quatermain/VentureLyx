export interface Organization {
  id: string;
  name: string;
  slug: string;
  role: string;
  modules: unknown;
  health: number | null;
  siteCount: number;
}

// GET /agency/overview — one row per org the caller belongs to. A null
// count means that org doesn't have the module on (not tracked), distinct
// from a real 0 (tracked, nothing pending).
export interface AgencyOverviewRow {
  id: string;
  name: string;
  slug: string;
  role: string;
  health: number | null;
  siteCount: number;
  pendingApprovals: number | null;
  newLeads: number | null;
  reviewsAwaitingReply: number | null;
}

// ---- Settings ----------------------------------------------------------
export interface OrgProfile {
  id: string;
  name: string;
  legal_name: string | null;
  previous_name: string | null;
  website_url: string | null;
  vertical: string | null;
  service_area: string | null;
  stripe_synced?: boolean | null;
}

export interface OrgDataExport {
  id: string;
  status: 'queued' | 'running' | 'done' | 'failed';
  created_at: string;
  finished_at: string | null;
  expires_at: string | null;
  error: string | null;
}

export type AIFeature =
  | 'seo_recommendations' | 'page_generation' | 'review_response'
  | 'next_best_action' | 'metric_explanation' | 'business_blueprint' | 'sequence_writing'
  | 'ai_visibility_check' | 'reply_classification' | 'followup_assistant' | 'seo_issue_fix'
  | 'competitor_critique';

export type AIProvider = 'anthropic' | 'openai';
export type AIProviderPreference = 'auto' | AIProvider;

export interface KnownModel {
  provider: AIProvider;
  model: string;
  label: string;
}

export interface AIModelOverride {
  provider: AIProvider;
  model: string;
}

export interface AIUsageByFeature {
  calls: number;
  tokens: number;
  estimatedCost: number;
}

export interface AISettingsResponse {
  providerPreference: AIProviderPreference;
  spendCapMonthly: number | null;
  modelOverrides: Partial<Record<AIFeature, AIModelOverride | null>>;
  featureSpendCaps: Partial<Record<AIFeature, number>>;
  connectedProviders: AIProvider[];
  hasSharedAnthropic: boolean;
  hasSharedOpenai: boolean;
  knownModels: KnownModel[];
  usageThisMonth: {
    byFeature: Partial<Record<AIFeature, AIUsageByFeature>>;
    totalEstimatedCost: number;
  };
}

export interface MeResponse {
  authenticated: boolean;
  mfaSatisfied?: boolean;
  user?: {
    id: string;
    email: string;
    name: string;
    isStaff: boolean;
    mfaEnabled: boolean;
  };
  currentOrgId?: string | null;
  role?: string | null;
  organizations?: Organization[];
}

export interface LoginResponse {
  mfaRequired: boolean;
  orgId: string | null;
  needsOrgChoice: boolean;
}

export interface CreateOrgResponse {
  id: string;
  name: string;
  slug: string;
  siteId: string | null;
  crawlQueued: boolean;
}

// ---- GET /command/summary --------------------------------------------------
export interface Opportunity {
  id: string;
  title: string;
  rationale: string;
  est_value_monthly: string | null;
  effort: string | null;
  confidence: string | null;
  score: string | null;
  kind: string;
  module: string;
}

export interface MoneyChannel {
  channel: string;
  amount: string;
}

export interface SeoSummary {
  health: number | null;
  technical: number | null;
  content: number | null;
  performance: number | null;
  local_seo: number | null;
  pages: number | null;
  broken_links: number | null;
  critical_issues: number | null;
  high_issues: number | null;
  computed_at: string | null;
  site_key: string | null;
  site_url: string | null;
}

export interface PipelineFunnelStage {
  stage: string;
  count: number;
  value: string;
}

// Growth Score sub-scores, each 0-100, null only when that dimension's
// module is disabled for the org — see api/src/lib/growthScore.ts.
export interface GrowthScoreBreakdown {
  score: number | null;
  visibility: number | null;
  reputation: number | null;
  sales: number | null;
  leadResponse: number | null;
  showRate: number | null;
}

export interface SummaryResponse {
  org: { name: string; vertical: string | null; modules: Record<string, boolean> | null };
  money: { collected: string; outstanding: string; last_month: string };
  channels: MoneyChannel[];
  opportunities: Opportunity[];
  seo: SeoSummary | null;
  leads: { new_leads: number; stale: number };
  work: { today_total: number; today_done: number; week: number };
  pipeline: { pipeline_value: string; open_deals: number };
  reputation: { avg_rating: string | null; review_count: number; recent_30d: number; replied: number };
  expenses: { this_month: string };
  pipelineFunnel: PipelineFunnelStage[];
  growthScore: GrowthScoreBreakdown;
  // docs/specs/speed-to-lead.md — the Next Best Action strings on the
  // Command Center are built from these two numbers client-side, not a
  // fixed string from the API, so they can carry a live link.
  leadResponse: { medianMinutes: number | null; leadsWaitingOver15m: number };
  // "Ask for a review" Next Best Action — same client-side-built-string
  // pattern as leadResponse above.
  reviewOps: { completedJobsNoRequest: number };
  // "N no-shows this week — follow up" Next Best Action, same pattern.
  appointmentOps: { noShows7d: number };
}

// Appointments & booking (Part 3) ------------------------------------------

export interface BusinessHourEntry {
  day_of_week: number;
  opens_at: string | null;
  closes_at: string | null;
}

export interface AppointmentType {
  id: string;
  name: string;
  duration_minutes: number;
  buffer_minutes: number;
  active: boolean;
}

export interface LeadFormField {
  key: string;
  label: string;
  type: 'text' | 'textarea' | 'select';
  required: boolean;
  options?: string[];
}

export interface LeadForm {
  id: string;
  slug: string;
  name: string;
  fields: LeadFormField[];
  success_message: string;
  redirect_url: string | null;
  turnstile_enabled: boolean;
  status: 'active' | 'disabled';
  created_at: string;
  updated_at: string;
  submission_count?: number;
  hosted_url: string;
  iframe: string;
  script: string;
}

export interface Appointment {
  id: string;
  title: string;
  notes: string | null;
  starts_at: string;
  ends_at: string;
  status: 'scheduled' | 'showed' | 'no_show' | 'cancelled';
  source: 'owner' | 'public_booking';
  type_name: string | null;
  party_id: string;
  party_name: string;
  party_email: string | null;
  party_phone: string | null;
}

export interface RevenueTrendPoint {
  month: string;
  month_key: string;
  amount: string;
}

// ---- GET /command/signals ---------------------------------------------------
// seo_issues.severity (used below by SeoIssueGroup) is a real `text` column
// with these four values. signals.severity is a *different* table — a
// smallint, lower number = more severe — see Signal below; don't reuse this
// type for it.
export type SignalSeverity = 'critical' | 'high' | 'medium' | 'low';

export interface Signal {
  id: number;
  module: string;
  signal_type: string;
  severity: number;
  summary: string;
  detail: Record<string, unknown> | null;
  detected_at: string;
}

// ---- ScaleSEO ----------------------------------------------------------------
export type SeoEnvironment = 'production' | 'staging' | 'development';

export interface SeoSite {
  id: string;
  key: string;
  name: string;
  url: string;
  enabled: boolean;
  render: boolean;
  max_pages: number;
  environment: SeoEnvironment;
  is_primary: boolean;
  in_health_score: boolean;
  last_crawl_at: string | null;
  next_crawl_at: string | null;
  crawl_schedule: string | null;
  health: number | null;
  pages: number | null;
  critical_issues: number | null;
  high_issues: number | null;
  crawl_count: number;
  page_count: number;
  issue_count: number;
  // Latest seo.crawl job for this site (job_queue) — null when none was
  // ever queued. The only source of queued/running/failed: seo_crawls rows
  // are written only once a crawl finishes.
  crawl_job_state: 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled' | 'dead' | null;
  crawl_job_error: string | null;
}

// ---- GET/PATCH /seo/sites/:siteId — crawler config, not health ------------
export interface SeoSiteConfig {
  id: string;
  key: string;
  name: string;
  url: string;
  enabled: boolean;
  render: boolean;
  max_pages: number;
  concurrency: number;
  delay_ms: number;
  timeout_s: number;
  respect_robots: boolean;
  crawl_schedule: string | null;
  environment: SeoEnvironment;
  is_primary: boolean;
  in_health_score: boolean;
}

// ---- POST/PATCH /seo/sites body -------------------------------------------
export interface SeoSiteInput {
  url: string;
  name: string;
  environment: SeoEnvironment;
  is_primary: boolean;
  render: boolean;
  in_health_score: boolean;
}

export interface SeoSiteCreateResponse {
  id: string;
  crawlQueued: boolean;
}

export interface SeoScoreDetail {
  health: number | null;
  technical: number | null;
  content: number | null;
  performance: number | null;
  local_seo: number | null;
  ai_visibility: number | null;
  pages: number | null;
  broken_links: number | null;
  critical_issues: number | null;
  high_issues: number | null;
  computed_at: string | null;
  started_at: string | null;
  pages_crawled: number | null;
  crawl_status: string | null;
}

export interface SeoIssueGroup {
  code: string;
  severity: SignalSeverity;
  auto_fixable: boolean;
  pages: number;
  examples: string[];
  example_detail: string | null;
}

export interface SeoTrendPoint {
  health: number | null;
  computed_at: string;
}

export interface SeoHealthDetail {
  // q.one() returns null when the site has no crawl yet (new site, or a
  // crawl that hasn't completed) — not a hypothetical, seo_scores simply
  // has no matching row until the first crawl finishes.
  score: SeoScoreDetail | null;
  issues: SeoIssueGroup[];
  trend: SeoTrendPoint[];
}

export interface SeoPage {
  url: string;
  status_code: number;
  title: string | null;
  title_len: number | null;
  meta_desc_len: number | null;
  h1_count: number | null;
  word_count: number | null;
  images_total: number | null;
  images_no_alt: number | null;
  response_ms: number | null;
  indexable: boolean;
  schema_types: unknown;
}

export interface CrawlResponse {
  queued: boolean;
  jobId?: number;
  reason?: string;
}

export interface SeoRanking {
  phrase: string;
  location_name: string;
  position: number | null;
  previous: number | null;
  movement: number | null;
  checked_on: string;
}

export interface SeoKeyword {
  id: string;
  phrase: string;
  search_volume: number | null;
  difficulty: number | null;
  intent: string | null;
  is_branded: boolean;
  est_value_monthly: string | null;
  position: number | null;
  checked_on: string | null;
}

export interface SeoCompetitor {
  id: string;
  name: string;
  domain: string;
  discovered: boolean;
  avg_position: string | null;
  tracked_keywords: number;
}

// ---- ScaleSEO: Competitor Analysis (crawl-based, docs/specs/scaleseo-competitors.md) ----
export type CompetitorCrawlStatus = 'none' | 'queued' | 'running' | 'ok' | 'error' | 'robots_blocked';

export interface CompetitorScores {
  technical: number | null;
  content: number | null;
  local: number | null;
  performance: number | null;
}

export interface CompetitorTopicRef {
  url: string;
  title: string | null;
}

export interface CompetitorComparisonEntry {
  id: string;
  name: string;
  domain: string;
  status: CompetitorCrawlStatus;
  crawled_at: string | null;
  error: string | null;
  pages_crawled: number;
  scores: CompetitorScores | null;
  // competitor - client; positive = competitor ahead, negative = we're ahead, null = no comparison yet.
  gaps: CompetitorScores | null;
  schema_gap: string[];
  schema_ahead: string[];
  content_gap: CompetitorTopicRef[];
  content_ahead: CompetitorTopicRef[];
  avg_response_ms: number | null;
  mobile_viewport: { pages_with: number; pages_checked: number } | null;
  sitemap_page_count: number | null;
  sitemap_is_index: boolean | null;
}

export interface CompetitorComparisonClient {
  scanned: boolean;
  scores: CompetitorScores | null;
  schema_types: string[];
  avg_response_ms: number | null;
  avg_internal_links: number | null;
  pages: Array<{ url: string; title: string | null; h1: string | null }>;
}

export interface CompetitorComparisonResponse {
  client: CompetitorComparisonClient;
  competitors: CompetitorComparisonEntry[];
}

export interface AddCompetitorResult {
  id: string;
  crawlQueued: boolean;
}

export interface SeoCrawlHistoryEntry {
  id: number;
  started_at: string;
  finished_at: string | null;
  status: string;
  pages_crawled: number;
  trigger: string;
  error: string | null;
  health: number | null;
}

export type ContentPageStatus = 'draft' | 'approved' | 'published';

export interface ContentPage {
  id: string;
  kind: string;
  url: string | null;
  slug: string | null;
  title: string | null;
  meta_description: string | null;
  h1: string | null;
  body?: string | null;
  schema_jsonld?: Record<string, unknown> | null;
  status: ContentPageStatus;
  generated_by: string | null;
  published_at: string | null;
  created_at: string;
  updated_at: string;
}

// ---- Reviews ---------------------------------------------------------------
export type ReviewSource = 'manual' | 'google' | 'facebook' | 'yelp';
export type ReviewResponseStatus = 'none' | 'drafted' | 'published';

export interface Review {
  id: string;
  source: ReviewSource;
  author_name: string;
  rating: number;
  body: string | null;
  reviewed_at: string;
  response_body: string | null;
  response_status: ReviewResponseStatus;
  responded_at: string | null;
}

// ---- Build (docs/specs/build-module.md) -----------------------------------

export type BuildActionKind = 'lead_followup' | 'review_request' | 'review_reply' | 'deal_followup' | 'growth_scan_fix';
export type BuildActionStatus = 'proposed' | 'approved' | 'rejected' | 'snoozed' | 'sent' | 'expired';

export interface BuildAction {
  id: string;
  kind: BuildActionKind;
  entity_type: string;
  entity_id: string;
  reason: string;
  channel: 'email' | 'sms' | null;
  draft_subject: string | null;
  draft_body: string | null;
  status: BuildActionStatus;
  snoozed_until: string | null;
  proposed_at: string;
}

// ---- Operate -------------------------------------------------------------
export interface Lead {
  id: string;
  display_name: string;
  lifecycle: string;
  city: string | null;
  last_activity_at: string | null;
  first_seen_at: string;
  channel: string | null;
  source: string | null;
  phone: string | null;
  deal_title: string | null;
  deal_value: string | null;
  owner_user_id: string | null;
  owner_name: string | null;
  reply_tag: ReplyTag | null;
  reply_tag_source: 'ai' | 'human' | null;
  last_reply_title: string | null;
  last_reply_body: string | null;
  last_reply_at: string | null;
  is_high_value: boolean;
  budget_min: string | null;
  budget_max: string | null;
}

export interface ScheduledJob {
  id: string;
  title: string;
  status: string;
  scheduled_start: string | null;
  display_name: string;
}

export interface OverdueInvoice {
  number: string;
  total: string;
  owed: string;
  due_on: string;
  display_name: string;
  days_overdue: number;
}

export interface OperateMoneyResponse {
  overdue: OverdueInvoice[];
  upcoming: { count: number; total: string };
}

export type WorkOrderStatus = 'scheduled' | 'dispatched' | 'in_progress' | 'complete' | 'cancelled';

export interface WorkOrderListItem {
  id: string;
  number: string | null;
  title: string;
  description: string | null;
  status: WorkOrderStatus;
  scheduled_start: string | null;
  scheduled_end: string | null;
  started_at: string | null;
  completed_at: string | null;
  party_id: string;
  party_name: string;
  created_at: string;
}

export type InvoiceStatus = 'draft' | 'sent' | 'partial' | 'paid' | 'void';

export interface InvoiceListItem {
  id: string;
  number: string;
  status: InvoiceStatus;
  subtotal: string;
  tax: string;
  total: string;
  amount_paid: string;
  balance: string;
  issued_on: string | null;
  due_on: string | null;
  paid_at: string | null;
  party_id: string;
  party_name: string;
  is_overdue: boolean;
  created_at: string;
}

export interface InvoiceLineItem {
  id: string;
  description: string;
  quantity: string;
  unit_price: string;
  taxable: boolean;
  position: number;
}

export interface InvoicePayment {
  id: string;
  amount: string;
  method: string | null;
  received_at: string;
}

export interface InvoiceDetail extends Omit<InvoiceListItem, 'is_overdue'> {
  lines: InvoiceLineItem[];
  payments: InvoicePayment[];
}

export type Lifecycle = 'new' | 'working' | 'qualified' | 'customer' | 'lost' | 'dormant';
export type PartyKind = 'person' | 'company';
export type ContactChannel = 'email' | 'phone' | 'sms' | 'whatsapp' | 'url';

export interface PartyListItem {
  id: string;
  display_name: string;
  company_name: string | null;
  lifecycle: Lifecycle;
  city: string | null;
  last_activity_at: string | null;
  first_seen_at: string;
  phone: string | null;
  email: string | null;
  lifetime_value: string;
  open_balance: string;
  first_touch_channel: string | null;
}

export interface PartyContact {
  id: string;
  channel: ContactChannel;
  value: string;
  label: string | null;
  is_primary: boolean;
}

export interface Party {
  id: string;
  kind: PartyKind;
  display_name: string;
  first_name: string | null;
  last_name: string | null;
  company_name: string | null;
  is_lead: boolean;
  is_customer: boolean;
  is_vendor: boolean;
  lifecycle: Lifecycle;
  city: string | null;
  address_line1: string | null;
  address_line2: string | null;
  region: string | null;
  postal_code: string | null;
  country: string;
  notes: string | null;
  tags: string[];
  first_seen_at: string;
  last_activity_at: string | null;
  first_response_at: string | null;
  response_source: 'email_sent' | 'marked_contacted' | 'status_change' | 'sms_draft_opened' | null;
}

export interface PartyCampaign {
  campaign_id: string;
  campaign_name: string;
  status: string;
  state: string | null;
  current_step: number | null;
  emails_sent: number;
  replies: number;
}

export interface PartyJob {
  id: string;
  number: string | null;
  title: string;
  status: string;
  scheduled_at: string | null;
  created_at: string;
}

export interface PartyQuote {
  id: string;
  number: string | null;
  status: string;
  total: string;
  sent_at: string | null;
  created_at: string;
}

export interface PartyInvoice {
  id: string;
  number: string | null;
  status: string;
  total: string;
  amount_paid: string;
  due_on: string | null;
  created_at: string;
}

export interface PartyDetail {
  party: Party & {
    first_touch_channel: string | null;
    first_touch_source: string | null;
    first_touch_at: string | null;
  };
  contacts: PartyContact[];
  money: {
    lifetime_value: string;
    open_balance: string;
    last_payment: { amount: string; received_at: string } | null;
  };
  campaigns: PartyCampaign[];
  jobs: PartyJob[];
  quotes: PartyQuote[];
  invoices: PartyInvoice[];
}

export interface TimelineEvent {
  id: number;
  event_type: string;
  module: string | null;
  title: string;
  body: string | null;
  actor_type: string;
  actor_label: string | null;
  occurred_at: string;
}

// ---- Leads & Pipeline (Grow -> Operate bridge) -----------------------------

export type ReplyTag = 'interested' | 'not_now' | 'not_a_fit' | 'question';

export interface PipelineStageDef {
  key: string;
  label: string;
  probability: number;
  is_won: boolean;
  is_lost: boolean;
}

export interface PipelineDeal {
  id: string;
  title: string;
  stage: string;
  status: string;
  value: string | null;
  owner_user_id: string | null;
  owner_name: string | null;
  created_at: string;
  updated_at: string;
  party_id: string;
  party_name: string;
  source: string;
  days_in_stage: number;
}

export interface PipelineBoard {
  pipeline: { id: string; stages: PipelineStageDef[] };
  deals: PipelineDeal[];
}

// ---- Service area / market_targets --------------------------------------
export interface ServiceLocation {
  id: string;
  name: string;
  slug: string;
  region: string | null;
  country?: string;
  radius_miles: string | null;
  is_primary: boolean;
  priority: number;
}

export type ServiceAreaMode = 'cities' | 'radius';

export interface ServiceArea {
  service_area_mode: ServiceAreaMode;
  service_radius_miles: string | null;
  address_line1: string | null;
  address_line2: string | null;
  city: string | null;
  region: string | null;
  postal_code: string | null;
  country: string;
  locations: ServiceLocation[];
}

export interface CoverageGap {
  catalog_item_id: string;
  service_name: string;
  location_id: string;
  location_name: string;
  market_target_id: string | null;
  status: string | null;
  uncovered_in_location: number;
}

// ---- Google Search Console ------------------------------------------------
export interface BillingSubscription {
  status: string;
  price_lookup_keys: string[];
  current_period_end: string | null;
  cancel_at: string | null;
}

export interface BillingStatus {
  subscription: BillingSubscription | null;
  trialDaysLeft: number | null;
  locked: boolean;
  lockedAt: string | null;
}

export interface GscStatus {
  connected: boolean;
  propertyUrl: string | null;
  status: string;
  lastSyncAt: string | null;
  lastError: string | null;
}

export interface GscQueryRow {
  query: string;
  page: string;
  clicks: number;
  impressions: number;
  ctr: string | null;
  position: string | null;
}

export interface GscQueriesResponse {
  connected: boolean;
  status: string;
  rows: GscQueryRow[];
}

export interface AiVisibilityTrendPoint {
  ai_visibility: number | null;
  computed_at: string;
}

// One row = one real model response to one real query, on the date checked.
// Never a ranking, never a guarantee — see db/migrations/017's header.
export interface AiAnswerCheck {
  query: string;
  provider: string;
  model: string;
  mentioned: boolean;
  position: number | null;
  competitors: string[];
  checked_at: string;
}

export interface AiVisibilityResponse {
  trend: AiVisibilityTrendPoint[];
  answerChecks: AiAnswerCheck[];
  lastChecked: string | null;
}

export type CatalogKind = 'service' | 'product' | 'package' | 'fee';

export interface CatalogItem {
  id: string;
  kind: CatalogKind;
  name: string;
  slug: string;
  description: string | null;
  sku: string | null;
  unit: string;
  unit_price: string | null;
  cost: string | null;
  taxable: boolean;
  duration_min: number | null;
  is_active: boolean;
  priority: number;
}

// ---- Grow ----------------------------------------------------------------

export type GrowCampaignStatus = 'draft' | 'running' | 'paused' | 'stopped' | 'done' | 'archived';

export interface GrowCampaign {
  id: string;
  name: string;
  status: GrowCampaignStatus;
  timezone: string;
  window_start: string;
  window_end: string;
  weekdays_only: boolean;
  daily_target: number;
  start_date: string | null;
  end_date: string | null;
  // Computed read-time, not stored — true once end_date has passed in the
  // campaign's own timezone. Nothing auto-transitions `status` (no worker
  // exists to do that); the UI uses this to show "Ended" instead of
  // leaving a running/paused campaign looking like it's just sitting idle.
  past_end_date: boolean;
  pause_reason: string | null;
  created_at: string;
  updated_at: string;
  auto_remove_hard_bounces: boolean;
}

export interface GrowResumeInfo {
  status: GrowCampaignStatus;
  pause_reason: string | null;
  sending_domains: string[];
  sent: number;
  bounced: number;
  complaints: number;
  bounce_rate: number;
  complaint_rate: number;
  bounce_threshold: number;
  complaint_threshold: number;
  sample_size_met: boolean;
  min_sample: number;
}

export interface GrowHeldInfo {
  held: number;
  byReason: Array<{ reason: string; count: number }>;
}

// ---- GET /grow/campaigns/:id/stats — lifetime, not just today ------------
export interface GrowCampaignStepStats {
  step_no: number;
  sent: number;
  remaining: number;
  replied: number;
  unsubscribed: number;
}

export interface GrowCampaignStats {
  sent: number;
  remaining: number;
  failed: number;
  replied: number;
  unsubscribed: number;
  contacts: {
    enrolled: number;
    pending: number;
    completed: number;
  };
  steps: GrowCampaignStepStats[];
}

export interface GrowSequenceStep {
  id: string;
  campaign_id: string;
  step_no: number;
  delay_days: number;
  applies_to_rank: number | null;
  subject_tmpl: string;
  body_tmpl: string;
  created_at: string;
  updated_at: string;
}

export interface GrowGeneratedStep {
  step_no: number;
  delay_days: number;
  applies_to_rank: number | null;
  subject_tmpl: string;
  body_tmpl: string;
}

export interface GrowSequenceGenerateResponse {
  steps: GrowGeneratedStep[];
}

export type GrowAssistInstruction = 'rewrite' | 'shorten' | 'tone' | 'direct';

export interface GrowProductUrl {
  label: string;
  url: string;
}

export interface GrowSenderProfile {
  sender_name: string | null;
  website_url: string | null;
  phone: string | null;
  contact_email: string | null;
  mailing_address: string | null;
  product_urls: GrowProductUrl[];
}

// ---- Grow sending setup -----------------------------------------------------

export type GrowSendingDomainProvider = 'spacemail' | 'google' | 'microsoft' | 'other';

export interface GrowExpectedDnsRecord {
  type: 'SPF' | 'DKIM' | 'DMARC';
  kind: 'TXT' | 'CNAME';
  name: string;
  value: string | null;
  instructions: string;
}

export type GrowDmarcPolicy = 'none' | 'quarantine' | 'reject';

export interface GrowSendingDomain {
  id: string;
  domain: string;
  provider: GrowSendingDomainProvider;
  spf_ok: boolean;
  dkim_ok: boolean;
  dmarc_ok: boolean;
  verified_at: string | null;
  enabled: boolean;
  // null rua = never customized; the record shown is still the old fixed
  // placeholder (lib/growSendingDomain.ts's buildExpectedRecords()).
  dmarc_rua: string | null;
  dmarc_ruf: string | null;
  dmarc_policy: GrowDmarcPolicy;
  dmarc_pct: number;
  expected_records: GrowExpectedDnsRecord[];
}

export interface GrowDnsCheckResult {
  type: 'SPF' | 'DKIM' | 'DMARC';
  ok: boolean;
  expected: string | null;
  found: string[];
  note: string;
}

export interface GrowVerifyDomainResponse extends GrowSendingDomain {
  checks: GrowDnsCheckResult[];
  subdomain_warning: string | null;
}

export type GrowMailboxStatus = 'warming' | 'active' | 'paused' | 'disabled';

export interface GrowMailbox {
  id: string;
  domain_id: string;
  domain: string;
  address: string;
  from_name: string;
  reply_to: string | null;
  smtp_host: string;
  smtp_port: number;
  imap_host: string | null;
  imap_port: number | null;
  username: string;
  warmup_started_on: string | null;
  steady_cap: number;
  status: GrowMailboxStatus;
  daily_cap: number;
  steady_cap_date: string | null;
  last_health_at: string | null;
  created_at: string;
  updated_at: string;
  // True if any grow_messages row references this mailbox — the UI uses
  // this to explain up front why the address field is locked, rather than
  // only surfacing it after a failed save.
  has_message_history: boolean;
  health_steps_down: number;
  health_reason: string | null;
}

export interface GrowSmtpTestResult {
  ok: boolean;
  messageId: string | null;
  response: string | null;
  error: string | null;
}

export interface GrowImapTestResult {
  ok: boolean;
  messageCount: number | null;
  error: string | null;
}

export interface GrowTestSendResponse {
  smtp: GrowSmtpTestResult;
  imap: GrowImapTestResult;
}

export interface GrowSendingReadiness {
  hasVerifiedDomain: boolean;
  hasActiveMailbox: boolean;
  ready: boolean;
}

// Campaign "Send test" (with merge) — distinct from GrowTestSendResponse
// above, which is the sending-setup mailbox connectivity check. This one
// renders a real sequence step for a real or hypothetical contact and
// sends it through a real mailbox, but writes nothing and touches no
// enrollment.
export interface GrowCampaignTestSendRenderResponse {
  subject: string;
  body: string;
  refused: boolean;
  refusal_reason: string | null;
}

export interface GrowCampaignTestSendResponse extends GrowCampaignTestSendRenderResponse {
  smtp: GrowSmtpTestResult | null;
}

// Sending-domain "Send test email" — same rendered-step shape as the
// campaign test-send above, plus which mailbox under the domain actually
// sent it (a domain can have more than one). Audited only; see
// routes/grow.ts's own comment on why this never touches grow_messages,
// enrollments, or suppression.
export interface GrowDomainTestSendResponse extends GrowCampaignTestSendRenderResponse {
  smtp: GrowSmtpTestResult | null;
  mailbox: { id: string; address: string };
}

export type GrowEnrollmentState =
  | 'active' | 'replied' | 'bounced' | 'unsubscribed' | 'completed' | 'held' | 'failed' | 'removed';

export type GrowSuppressionReason =
  | 'unsubscribed' | 'hard_bounce' | 'complaint' | 'manual' | 'chain_overflow';

export interface GrowContactListItem {
  id: string;
  email: string;
  first_name: string | null;
  contact_name: string | null;
  role: string | null;
  contact_rank: number;
  entity_name: string | null;
  region: string | null;
  city: string | null;
  state: string | null;
  recipient_domain: string;
  tier: string | null;
  is_chain: boolean;
  domain_rank: number | null;
  source_profile: string | null;
  created_at: string;
  // Whichever enrollment is "current" for this row: the contact's most
  // recently touched one across any campaign by default, or specifically
  // its enrollment in the campaign the list is filtered to, once a
  // campaign filter is set — see api/src/routes/grow.ts's CONTACT_JOIN_SQL.
  enrollment_id: string | null;
  latest_enrollment_state: GrowEnrollmentState | null;
  enrollment_campaign_id: string | null;
  suppression_id: string | null;
  suppression_reason: GrowSuppressionReason | null;
  suppression_created_at: string | null;
}

export interface GrowContactIdsResponse {
  ids: string[];
  truncated: boolean;
}

export interface GrowContactCreateResponse {
  id: string;
  email: string;
  first_name: string | null;
  contact_name: string | null;
  role: string | null;
  contact_rank: number;
  entity_name: string | null;
  region: string | null;
  city: string | null;
  state: string | null;
  recipient_domain: string;
  tier: string | null;
  is_chain: boolean;
  domain_rank: number | null;
  source_profile: string | null;
  created_at: string;
}

export interface GrowBulkDeleteContactsResponse {
  deleted: number;
  blocked: Array<{ id: string; email: string }>;
}

export interface GrowSuppressResponse {
  alreadySuppressed: boolean;
  suppression: { id: string; reason: GrowSuppressionReason; created_at: string };
}

export interface GrowBulkSuppressResponse {
  suppressed: number;
  alreadySuppressed: number;
}

export interface GrowBulkRemoveResponse {
  removed: number;
  cancelled: number;
  ungated: number;
  suppressed: number;
}

export interface GrowClearAllContactsResponse {
  deleted: number;
}

export interface GrowContactPreview {
  contact_id: string;
  campaign_id: string;
  campaign_name: string;
  enrollment_id: string;
  step_no: number;
  to: string;
  subject: string;
  body: string;
  unsubscribe_url: string;
  refused: boolean;
  refusal_reason: string | null;
}

export type GrowMessageStatus = 'queued' | 'sending' | 'sent' | 'failed' | 'bounced' | 'cancelled';

export type GrowBounceType = 'hard' | 'soft' | 'block' | 'unknown';

export interface GrowMessage {
  id: string;
  campaign_id: string;
  contact_id: string;
  mailbox_id: string;
  // Which of the org's mailboxes actually sent this — join, not stored
  // redundantly. Null only if the mailbox row itself was since deleted.
  mailbox_address: string | null;
  step_no: number;
  recipient_domain: string;
  subject: string;
  status: GrowMessageStatus;
  scheduled_at: string;
  sent_at: string | null;
  attempts: number;
  error: string | null;
  bounce_code: string | null;
  bounce_type: GrowBounceType | null;
  bounce_reason_raw: string | null;
  bounced_at: string | null;
  // Recomputed server-side at read time from bounce_code/bounce_reason_raw
  // (lib/growBounceClassify.ts) — present only on a bounced row.
  category?: string;
  explanation?: string;
  action?: string;
}

export interface GrowBounceSummary {
  total: number;
  hard: number;
  soft: number;
  block: number;
  unknown: number;
  // Permanent = hard only; Recoverable = soft + block + unknown — see
  // docs/specs/grow-recoverable-bucket.md.
  permanent: number;
  recoverable: number;
  // Ready alternate-channel drafts awaiting the one required human click.
  drafts_ready: number;
}

export type GrowFallbackDraftStatus = 'draft' | 'sent' | 'failed' | 'skipped_adhoc' | 'discarded';

export interface GrowRecoverableMessage {
  id: string;
  campaign_id: string;
  campaign_name: string;
  step_no: number;
  subject: string;
  mailbox_address: string;
  bounce_code: string | null;
  bounce_type: 'soft' | 'block' | 'unknown';
  bounce_reason_raw: string | null;
  // Null on a handful of historically-backfilled rows that never captured
  // a real bounce timestamp (see docs — a fixed capture-path gap from
  // 2026-10). created_at is always present as a fallback for those.
  bounced_at: string | null;
  created_at: string;
  attempts: number;
  category: string;
  explanation: string;
  action: string;
  contact: { id: string; email: string; contact_name: string | null; entity_name: string | null };
  suppressed: boolean;
  needs_manual: boolean;
  // Cheap guards only (suppressed / already-resent / 2-attempt cap) — the
  // live domain-auth and circuit-breaker checks only run on the actual
  // resend attempt, so this can still come back refused even when true.
  resendable: boolean;
  // null = no alternate-channel draft exists for this contact+campaign yet
  // (org may have the feature off, or this bounce_type isn't a trigger).
  draft_status: GrowFallbackDraftStatus | null;
}

export interface GrowResendResult {
  results: Array<{ id: string; ok: boolean; reason: string | null }>;
}

export interface GrowAlternateChannelSettings {
  enabled: boolean;
  sender_mailbox_id: string | null;
  sender_adhoc_address: string | null;
  trigger_bounce_types: Array<'block' | 'soft'>;
  business_context: string | null;
}

// ---- LeadSource ------------------------------------------------------------
export interface LeadSourceStateSettings {
  state: string;
  counties: string[];
  cities: string[];
  filing_types: string[];
  file_date_window_days: number;
  include_dba: boolean;
  updated_at: string | null;
}

export interface LeadSourceSettingsResponse {
  states: LeadSourceStateSettings[];
}

export type LeadSourceEnrichmentStatus = 'new' | 'enriching' | 'enriched' | 'skipped';

export interface LeadSourceLead {
  id: string;
  source: 'fl_sunbiz_cor' | 'fl_sunbiz_fic' | 'co_opendata' | 'ny_opendata' | 'ct_opendata' | 'pa_opendata';
  source_id: string;
  enrichment_status: LeadSourceEnrichmentStatus;
  business_name: string | null;
  business_type: string | null;
  principal_address: string | null;
  principal_city: string | null;
  principal_state: string | null;
  principal_zip: string | null;
  file_date: string | null;
  registered_agent_name: string | null;
  registered_agent_type: string | null;
  phone: string | null;
  email: string | null;
  first_seen_at: string;
  last_seen_at: string;
  business_type_guess: string | null;
  business_type_guess_is_guess: true | null;
}

export interface LeadSourceLeadsPage {
  items: LeadSourceLead[];
  total: number;
  page: number;
  page_size: number;
}

export interface LeadSourceFilters {
  states: string[];
  counties: string[];
  cities: string[];
  zips: string[];
  filing_types: string[];
  file_date_window_days: number;
  name_keywords: string[];
  include_dba: boolean;
}

export interface LeadSourceSavedSearch extends LeadSourceFilters {
  id: string;
  name: string;
  created_at: string;
  updated_at: string;
}

export interface LeadSourceSearchResult {
  source: 'fl_sunbiz_cor' | 'fl_sunbiz_fic' | 'co_opendata' | 'ny_opendata' | 'ct_opendata' | 'pa_opendata';
  source_id: string;
  state: string;
  business_name: string | null;
  business_type: string | null;
  principal_city: string | null;
  principal_zip: string | null;
  county: string | null;
  file_date: string | null;
  business_type_guess: string | null;
  business_type_guess_is_guess: true | null;
}

export interface LeadSourceAssistedFilters extends LeadSourceFilters {
  assist_failed: boolean;
}

export interface LeadSourceStateCatalogEntry {
  state: string;
  name: string;
  access: 'available' | 'planned';
  access_type: string | null;
  cadence: string | null;
  format: string | null;
  has_county_field: boolean | null;
  cost_notes: string | null;
  terms_url: string | null;
  confirmed: boolean;
  source_note: string;
}

export interface LeadSourceStateSupport {
  org_in_supported_state: boolean;
  org_states: string[];
  catalog: LeadSourceStateCatalogEntry[];
}

export interface LeadSourceNationwideProviderKey {
  provider: string;
  key_last4: string;
  status: 'untested' | 'ok' | 'invalid' | 'quota_exceeded';
  last_tested_at: string | null;
  last_error: string | null;
  created_at: string;
}

export interface LeadSourceNationwideProvider {
  platform_access: boolean;
  byo_key: LeadSourceNationwideProviderKey | null;
}

export interface LeadSourceProviderKey {
  key_last4: string;
  status: 'untested' | 'ok' | 'invalid' | 'quota_exceeded';
  monthly_search_cap: number;
  searches_this_month: number;
  searches_month_reset_at: string;
  last_tested_at: string | null;
  last_error: string | null;
  created_at: string;
}

// Part A: email verification is a provider interface (ZeroBounce,
// MillionVerifier, NeverBounce) — shared by Grow (verify-on-import) and
// LeadSource (enrichment), one Settings card for all three.
export type EmailVerifyProviderKind = 'zerobounce' | 'millionverifier' | 'neverbounce';

export interface EmailVerifyProviderKey {
  provider: EmailVerifyProviderKind;
  key_last4: string;
  status: 'untested' | 'ok' | 'invalid' | 'error';
  last_credits: number | null;
  last_tested_at: string | null;
  last_error: string | null;
  created_at: string;
}

export interface EmailVerifyOverview {
  activeProvider: EmailVerifyProviderKind;
  providers: Record<EmailVerifyProviderKind, EmailVerifyProviderKey | null>;
}

// ---- Operate intake keys --------------------------------------------------
export interface OperateIntakeKey {
  id: string;
  label: string;
  key_prefix: string;
  created_at: string;
  last_used_at: string | null;
  revoked_at: string | null;
}

export interface OperateIntakeKeyCreated {
  id: string;
  key: string; // full raw key — present only in the create response, shown once
  key_prefix: string;
  label: string;
}

// docs/specs/speed-to-lead.md
export interface LeadResponseSettings {
  instantAlertsEnabled: boolean;
  autoReplyEnabled: boolean;
  autoReplyTemplate: string;
  highValueThreshold: number | null;
}

// ---- Meta Pixel + Conversions API (058_meta_capi_high_value_leads.sql) ----
export interface MetaCapiIntegration {
  dataset_id: string;
  access_token_last4: string;
  test_event_code: string | null;
  map_lead: boolean;
  map_qualified_lead: boolean;
  map_purchase: boolean;
  status: 'untested' | 'ok' | 'error';
  last_tested_at: string | null;
  last_error: string | null;
  created_at: string;
}

export interface ReviewSettings {
  googleReviewUrl: string | null;
}

// GET /reviews/request-draft/:partyId — "Ask for a review" (reviews phase 1).
export interface ReviewRequestDraft {
  eligible: boolean;
  reason: 'no_review_link' | 'cooldown' | null;
  nextEligibleAt: string | null;
  reviewUrl: string | null;
  email: string | null;
  phone: string | null;
  subject: string;
  message: string;
}

// ---- Team (members / invites) ---------------------------------------------
export interface TeamMember {
  id: string; // memberships.id
  user_id: string;
  email: string;
  full_name: string | null;
  role: 'owner' | 'admin' | 'manager' | 'staff' | 'viewer';
  accepted_at: string | null;
  created_at: string;
}

export interface TeamInvite {
  id: string;
  email: string;
  role: 'admin' | 'manager' | 'staff' | 'viewer';
  expires_at: string;
  created_at: string;
  invited_by_name: string | null;
}

// ---- 2FA (TOTP) enrollment --------------------------------------------------
export interface MfaSetupResponse {
  secret: string;
  otpauthUri: string;
  qrDataUri: string;
}

export interface MfaConfirmResponse {
  ok: true;
  recoveryCodes: string[]; // shown once, never retrievable again
}

export interface GrowFallbackDraft {
  id: string;
  contact_id: string;
  email: string;
  contact_name: string | null;
  entity_name: string | null;
  campaign_id: string;
  campaign_name: string;
  original_message_id: string;
  sender_address: string;
  subject: string;
  intro_body: string;
  status: GrowFallbackDraftStatus;
  generated_at: string;
}

export interface GrowFallbackDraftSendResult {
  results: Array<{ draft_id: string; status: 'sent' | 'failed' | 'skipped_adhoc'; reason?: string }>;
}

export interface GrowGenerateDraftsResult {
  results: Array<{ message_id: string; ok: boolean; reason?: string; draft_id?: string }>;
}

export interface GrowMailboxCapacity {
  id: string;
  address: string;
  status: string;
  cap: number;
  sent_today: number;
  remaining: number;
  // Warmup health gate (docs/specs/grow-warmup-coach-spec.md section 3) —
  // 0 = healthy, cap is the full warmup-ramp value above. >0 = the ramp's
  // own cap is being held this many 5/day steps lower; health_reason says
  // why (a live violation, or how far through the recovery week it is).
  health_steps_down: number;
  health_reason: string | null;
  health_evaluated_at: string | null;
}

export interface GrowDomainCapacity {
  domain: string;
  daily_cap: number;
  sent_today: number;
  remaining: number;
}

export interface GrowStatsSendingDomain {
  id: string;
  domain: string;
  enabled: boolean;
  spf_ok: boolean;
  dkim_ok: boolean;
  dmarc_ok: boolean;
  verified_at: string | null;
}

export interface GrowStats {
  sent_today: number;
  queue_depth: number;
  contacts_enrolled: number;
  bounce_rate: number;
  bounce_threshold: number;
  complaint_rate: number;
  complaint_threshold: number;
  sending_domains: GrowStatsSendingDomain[];
  mailbox_capacity: GrowMailboxCapacity[];
  domain_capacity: GrowDomainCapacity[];
}

// ---- Grow schedule & pacing -------------------------------------------------

export interface GrowDomainPolicy {
  id: string | null;
  domain: string;
  daily_cap: number;
  enrolled_contacts: number;
  sent_today: number;
  remaining: number;
  is_default: boolean;
  is_consumer: boolean;
  is_saved: boolean;
}

export type GrowScheduleBinding = 'mailbox_capacity' | 'domain_caps' | 'daily_target';

export interface GrowScheduleDay {
  date: string;
  mailbox_capacity: number;
  domain_capacity: number;
  daily_target: number;
  sent: number;
  binding: GrowScheduleBinding;
}

export interface GrowScheduleProjection {
  completion_date: string | null;
  horizon_exceeded: boolean;
  // True when the campaign's own end_date was reached with sends still
  // remaining — a real deadline missed, distinct from horizon_exceeded
  // (this projection's own 180-day simulation cap).
  deadline_exceeded: boolean;
  remaining_sends: number;
  blocked_reason: 'no_mailbox_capacity' | 'no_domain_capacity' | null;
  days: GrowScheduleDay[];
  start_date: string | null;
  end_date: string | null;
  // null when end_date isn't set — there's no deadline to be on/off track
  // against. false means completion_date is null or falls after end_date.
  on_track: boolean | null;
  // Smallest daily_target that would finish by end_date under the same
  // mailbox ramp and domain caps, only computed when on_track is false.
  // Null either when there's no deadline, or when even an unlimited
  // daily_target can't finish in time — meaning capacity itself, not the
  // target, is the real constraint.
  needed_daily_target: number | null;
}

export interface GrowCircuitBreaker {
  sent: number;
  bounced: number;
  complaints: number;
  bounce_rate: number;
  bounce_threshold: number;
  complaint_rate: number;
  complaint_threshold: number;
  sample_size_met: boolean;
  min_sample: number;
}

export interface GrowMailboxRampPoint {
  date: string;
  cap: number;
}

export interface GrowMailboxRamp {
  id: string;
  address: string;
  status: GrowMailboxStatus;
  steady_cap: number;
  warmup_started_on: string | null;
  steady_cap_date: string | null;
  current_cap: number;
  points: GrowMailboxRampPoint[];
}

export interface GrowScheduleProjectionResponse {
  circuit_breaker: GrowCircuitBreaker;
  projection: GrowScheduleProjection;
  mailbox_ramps: GrowMailboxRamp[];
}

// ---- Grow campaign reports --------------------------------------------------

export interface GrowReportContacts {
  total: number;
  verified: number;
  unverified: number;
  held: number;
  suppressed: number;
}

export interface GrowReportSending {
  sent: number;
  delivered: null;
  bouncedHard: number;
  bouncedSoft: number;
  replied: number;
  unsubscribed: number;
  remaining: number;
  removed: number;
  terminal: number;
}

export interface GrowReportMailboxHealth {
  address: string;
  status: string;
  attempts: number;
  bounced: number;
  bounceRatePct: number | null;
  safeLimitPct: number;
  stepsDown: number;
  healthySince: string | null;
  currentCap: number;
  steadyCap: number;
}

export interface GrowReportDailyPoint { date: string; sent: number; bounced: number }

export interface GrowCampaignReport {
  id: string;
  name: string;
  status: string;
  contacts: GrowReportContacts;
  sending: GrowReportSending;
  dailyLimit: number;
  estimatedFinishDate: string | null;
  whyPausedOrSlow: string[];
  mailboxHealth: GrowReportMailboxHealth[];
  dailySeries: GrowReportDailyPoint[];
}

export interface GrowOrgSummaryCampaign {
  id: string; name: string; status: string;
  totalContacts: number; remaining: number; dailyLimit: number; estimatedFinishDate: string | null;
}

export interface GrowOrgSummary {
  orgName: string;
  generatedAt: string;
  totals: {
    campaigns: number; contacts: number; sent: number;
    bouncedHard: number; bouncedSoft: number; replied: number; unsubscribed: number;
  };
  campaigns: GrowOrgSummaryCampaign[];
}

// ---- Grow contacts import --------------------------------------------------

export interface GrowImportSlotMapping {
  label: string;
  rank: number | null;
  fields: Record<string, string | null>;
}

export interface GrowImportMapping {
  format: 'long' | 'wide';
  shared: Record<string, string | null>;
  slots: GrowImportSlotMapping[];
}

export interface GrowImportInspectResponse {
  headers: string[];
  rowCount: number;
  sampleRows: Record<string, string>[];
  suggestedMapping: GrowImportMapping;
  hasSavedProfile: boolean;
  usedSavedProfile: boolean;
  autoDetected: boolean;
  note: string | null;
}

export interface GrowImportRejectionExample {
  line: number;
  email: string;
  detail: string;
}

export interface GrowImportRejectionGroup {
  code: string;
  count: number;
  examples: GrowImportRejectionExample[];
}

export interface GrowImportRejection {
  line: number;
  email: string;
  code: string;
  detail: string;
}

export interface GrowImportSummary {
  totalRows: number;
  acceptedCount: number;
  rejectedCount: number;
  byTier: Array<{ tier: string; count: number }>;
  uniqueDomains: number;
  rejectionsByCode: GrowImportRejectionGroup[];
  /** Every rejection, uncapped — for a "download the full list" export. */
  rejections: GrowImportRejection[];
  /** Verify-on-import breakdown of acceptedCount. All zero for an import
   *  that predates this feature. */
  validCount: number;
  riskyCount: number;
  unknownCount: number;
  /** No ZeroBounce key configured, or the provider call itself failed —
   *  enrolled, held (growEnroll.ts), same as risky/unknown. */
  unverifiedCount: number;
  roleAddressCount: number;
}

export interface GrowImportPreviewResponse extends GrowImportSummary {
  note: string | null;
  dedupedExisting: number;
  skippedAlreadyInAnotherCampaign: number;
  /** Already on this org's do-not-contact list — won't be enrolled. */
  suppressed: number;
  /** false = this org has no active email-verify provider configured
   *  (Settings — ZeroBounce, MillionVerifier or NeverBounce) — every
   *  contact here that would otherwise have been "valid" is unverified
   *  and held instead. */
  emailVerifyProviderConfigured: boolean;
}

export interface GrowImportCommitResponse extends GrowImportSummary {
  note?: string | null;
  created: number;
  dedupedExisting: number;
  skippedAlreadyInAnotherCampaign: number;
  suppressed: number;
  enrolled: number;
}

// ---- Operate: import existing invoices ---------------------------------
export type InvoiceImportField =
  | 'customer_name' | 'customer_email' | 'invoice_number' | 'issue_date' | 'due_date'
  | 'description' | 'total' | 'amount_paid' | 'paid_date' | 'status';

export type InvoiceImportMapping = Partial<Record<InvoiceImportField, string>>;

export interface InvoiceImportInspectResponse {
  headers: string[];
  rowCount: number;
  sampleRows: Record<string, string>[];
  suggestedMapping: InvoiceImportMapping;
  note: string | null;
}

export interface InvoiceImportRejection {
  line: number;
  customer: string;
  reason: string;
}

export interface InvoiceImportPreviewResponse {
  totalRows: number;
  acceptedCount: number;
  rejectedCount: number;
  alreadyImported: number;
  customersNew: number;
  customersLinked: number;
  totalAmount: string;
  outstandingAmount: string;
  rejections: InvoiceImportRejection[];
  note: string | null;
}

export interface InvoiceImportCommitResponse {
  created: number;
  partiesCreated: number;
  partiesLinked: number;
  paymentsRecorded: number;
  alreadyImported: number;
  rejectedCount: number;
  rejections: InvoiceImportRejection[];
  totalAmount: string;
  outstandingAmount: string;
}

// ---- Operate: import existing customers --------------------------------
export type CustomerImportField = 'name' | 'email' | 'phone' | 'company' | 'address' | 'city' | 'lifecycle';
export type CustomerImportMapping = Partial<Record<CustomerImportField, string>>;

export interface GenericImportRejection {
  line: number;
  label: string;
  reason: string;
}

export interface CustomerImportInspectResponse {
  headers: string[];
  rowCount: number;
  sampleRows: Record<string, string>[];
  suggestedMapping: CustomerImportMapping;
  note: string | null;
}

export interface CustomerImportPreviewResponse {
  totalRows: number;
  acceptedCount: number;
  rejectedCount: number;
  customersNew: number;
  customersLinked: number;
  rejections: GenericImportRejection[];
  note: string | null;
}

export interface CustomerImportCommitResponse {
  created: number;
  linked: number;
  rejectedCount: number;
  rejections: GenericImportRejection[];
}

// ---- Operate: import existing jobs --------------------------------------
export type JobImportField = 'title' | 'customer_name' | 'customer_email' | 'status' | 'scheduled_date' | 'notes';
export type JobImportMapping = Partial<Record<JobImportField, string>>;

export interface JobImportInspectResponse {
  headers: string[];
  rowCount: number;
  sampleRows: Record<string, string>[];
  suggestedMapping: JobImportMapping;
  note: string | null;
}

export interface JobImportPreviewResponse {
  totalRows: number;
  acceptedCount: number;
  rejectedCount: number;
  alreadyImported: number;
  customersNew: number;
  customersLinked: number;
  rejections: GenericImportRejection[];
  note: string | null;
}

export interface JobImportCommitResponse {
  created: number;
  partiesCreated: number;
  partiesLinked: number;
  alreadyImported: number;
  rejectedCount: number;
  rejections: GenericImportRejection[];
}

// ---- Admin ---------------------------------------------------------------
export interface AdminSummary {
  userCount: number;
  orgCount: number;
  waitlistNewCount: number;
}

export interface PushPreferences {
  subscribed: boolean;
  notify_new_lead: boolean;
  notify_high_value_lead: boolean;
  notify_approval_pending: boolean;
}

export interface AdminMetrics {
  signups_by_day: { day: string; count: number }[];
  active_trials: number;
  trial_to_paid: { resolved: number; converted: number; rate: number | null };
  mrr: { amount_cents: number | null; active_subscribers: number; error: string | null };
  churn: { canceled_this_month: number; active_base: number; rate: number | null };
  active_orgs: number;
  module_usage: { module: string; org_count: number }[];
  approval_actions_by_day: { day: string; count: number }[];
  attribution: { source: string; signups: number; trials: number; paid: number }[];
}

export interface CronHealthEntry {
  job_name: string;
  last_attempt_at: string | null;
  last_success_at: string | null;
  last_error: string | null;
  last_detail: string | null;
  is_stale: boolean;
}

export interface CronHealthResponse {
  jobs: CronHealthEntry[];
  diskUsagePercent: number;
}

export interface UptimeCheckEntry {
  target: string;
  checked_at: string;
  up: boolean;
  status_code: number | null;
  response_ms: number | null;
  error: string | null;
}

export interface UptimeResponse {
  targets: Array<{ target: string; current: UptimeCheckEntry | null; history: UptimeCheckEntry[] }>;
}

export interface AdminUser {
  id: string;
  email: string;
  full_name: string;
  is_platform_staff: boolean;
  mfa_enabled: boolean;
  last_login_at: string | null;
  created_at: string;
}

export type OrgModules = Record<string, boolean>;

export interface AdminOrganization {
  id: string;
  name: string;
  slug: string;
  status: string;
  vertical: string | null;
  modules: OrgModules;
  created_at: string;
  owner_email: string | null;
  member_count: number;
  site_count: number;
}

export interface AdminOrgMember {
  id: string;
  email: string;
  full_name: string;
  role: string;
  member_since: string;
}

export interface AdminOrgSite {
  id: string;
  in_health_score: boolean;
  is_primary: boolean;
}

export interface AdminOrganizationDetail {
  id: string;
  name: string;
  legal_name: string | null;
  previous_name: string | null;
  slug: string;
  status: string;
  vertical: string | null;
  website_url: string | null;
  modules: OrgModules;
  created_at: string;
  members: AdminOrgMember[];
  sites: AdminOrgSite[];
}

// ---- Admin :: Billing / Stripe --------------------------------------------
export interface AdminBillingKeyStatus {
  configured: boolean;
  mode: 'live' | 'test' | null;
  masked: string | null;
}

export interface AdminBillingCatalogPrice {
  lookupKey: string;
  expectedCents: number;
  interval: 'month' | null;
  stripePriceId: string | null;
  stripeCents: number | null;
  requiresModuleMapping: boolean;
  modulesMatch: boolean;
  ok: boolean;
}

export interface AdminBillingCatalogProduct {
  productKey: string;
  productName: string;
  prices: AdminBillingCatalogPrice[];
}

export interface AdminBillingEntitlement {
  orgId: string;
  orgName: string;
  status: string;
  modules: string[];
  updatedAt: string;
}

export interface AdminBillingStatus {
  mode: 'live' | 'test';
  modeConfirmedViaStripe: boolean;
  keys: {
    secretKey: AdminBillingKeyStatus;
    publishableKey: AdminBillingKeyStatus;
    webhookSecretConfigured: boolean;
    modeMismatch: boolean;
    hintMismatch: boolean;
  };
  webhook: {
    expectedUrl: string;
    lastEvent: { type: string; processedAt: string } | null;
    note: string;
  };
  catalog: AdminBillingCatalogProduct[];
  recentEntitlements: AdminBillingEntitlement[];
}

export interface AdminBillingSyncResult {
  ok: boolean;
  log: string;
}

// ---- Guided setup checklist ------------------------------------------------
export type SetupStepKey =
  | 'company_profile' | 'lead_capture' | 'google_review' | 'booking_page'
  | 'invite_teammate' | 'lead_alerts' | 'growth_scan';

export interface SetupStep {
  key: SetupStepKey;
  done: boolean;
}

export interface SetupProgress {
  steps: SetupStep[];
  done: number;
  total: number;
  dismissed: boolean;
}

export type WaitlistStatus = 'new' | 'contacted' | 'converted';

export interface WaitlistEntry {
  id: string;
  email: string;
  business_name: string | null;
  website_url: string | null;
  phone: string | null;
  interest: string | null;
  source_page: string | null;
  status: WaitlistStatus;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

// ---- Help Center -----------------------------------------------------------

export type HelpSection = 'getting-started' | 'modules' | 'security' | 'rules' | 'faq';

export interface HelpArticleMeta {
  slug: string;
  title: string;
  section: HelpSection;
  module: string | null;
  order: number;
  summary: string;
}

export interface HelpArticle extends HelpArticleMeta {
  body: string;
  toc: Array<{ id: string; text: string; level: number }>;
}

export interface HelpSearchHit {
  slug: string;
  title: string;
  section: HelpSection;
  snippet: string;
}
