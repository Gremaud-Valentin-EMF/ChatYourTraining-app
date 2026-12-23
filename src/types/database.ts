export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[];

export type SportType =
  | "running"
  | "cycling"
  | "swimming"
  | "strength"
  | "triathlon"
  | "other";
export type ActivityStatus =
  | "planned"
  | "completed"
  | "skipped"
  | "in_progress";
export type IntegrationProvider = "strava" | "whoop" | "garmin" | "manual";
export type CoachMemoryCategory =
  | "injury"
  | "equipment"
  | "constraint"
  | "preference"
  | "other";
export type ObjectivePriority = "A" | "B" | "C";
export type ActivityStreamType =
  | "time"
  | "heartrate"
  | "power"
  | "cadence"
  | "speed"
  | "distance"
  | "altitude";

export interface Database {
  public: {
    Tables: {
      users: {
        Row: {
          coach_welcomed_at: string | null;
          id: string;
          email: string;
          full_name: string | null;
          avatar_url: string | null;
          timezone: string;
          locale: string;
          onboarding_completed: boolean;
          latitude: number | null;
          longitude: number | null;
          location_updated_at: string | null;
          gender: "male" | "female" | null;
          training_availability: Json | null;
          training_goal: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          coach_welcomed_at?: string | null;
          id: string;
          email: string;
          full_name?: string | null;
          avatar_url?: string | null;
          timezone?: string;
          locale?: string;
          onboarding_completed?: boolean;
          latitude?: number | null;
          longitude?: number | null;
          location_updated_at?: string | null;
          gender?: "male" | "female" | null;
          training_availability?: Json | null;
          training_goal?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          coach_welcomed_at?: string | null;
          id?: string;
          email?: string;
          full_name?: string | null;
          avatar_url?: string | null;
          timezone?: string;
          locale?: string;
          onboarding_completed?: boolean;
          latitude?: number | null;
          longitude?: number | null;
          location_updated_at?: string | null;
          gender?: "male" | "female" | null;
          training_availability?: Json | null;
          training_goal?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      physiological_data: {
        Row: {
          id: string;
          user_id: string;
          weight_kg: number | null;
          height_cm: number | null;
          birth_date: string | null;
          hr_max: number | null;
          hr_rest: number | null;
          lthr: number | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          weight_kg?: number | null;
          height_cm?: number | null;
          birth_date?: string | null;
          hr_max?: number | null;
          hr_rest?: number | null;
          lthr?: number | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          weight_kg?: number | null;
          height_cm?: number | null;
          birth_date?: string | null;
          hr_max?: number | null;
          hr_rest?: number | null;
          lthr?: number | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      sports: {
        Row: {
          id: string;
          name: string;
          name_fr: string;
          icon: string;
          color: string;
          created_at: string;
        };
        Insert: {
          id?: string;
          name: string;
          name_fr: string;
          icon: string;
          color: string;
          created_at?: string;
        };
        Update: {
          id?: string;
          name?: string;
          name_fr?: string;
          icon?: string;
          color?: string;
          created_at?: string;
        };
        Relationships: [];
      };
      user_sports: {
        Row: {
          id: string;
          user_id: string;
          sport_id: string;
          level: string;
          vma_kmh: number | null;
          ftp_watts: number | null;
          css_per_100m: number | null;
          threshold_pace_per_km: number | null;
          target_hours_per_week: number | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          sport_id: string;
          level?: string;
          vma_kmh?: number | null;
          ftp_watts?: number | null;
          css_per_100m?: number | null;
          threshold_pace_per_km?: number | null;
          target_hours_per_week?: number | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          sport_id?: string;
          level?: string;
          vma_kmh?: number | null;
          ftp_watts?: number | null;
          css_per_100m?: number | null;
          threshold_pace_per_km?: number | null;
          target_hours_per_week?: number | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      objectives: {
        Row: {
          sport_id: string | null;
          id: string;
          user_id: string;
          name: string;
          family: string;
          status: string;
          event_date: string | null;
          event_type: string | null;
          target_date: string | null;
          priority: ObjectivePriority;
          target_time: string | null;
          notes: string | null;
          metadata: Json | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          sport_id?: string | null;
          id?: string;
          user_id: string;
          name: string;
          family?: string;
          status?: string;
          event_date?: string | null;
          event_type?: string | null;
          target_date?: string | null;
          priority?: ObjectivePriority;
          target_time?: string | null;
          notes?: string | null;
          metadata?: Json | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          sport_id?: string | null;
          id?: string;
          user_id?: string;
          name?: string;
          family?: string;
          status?: string;
          event_date?: string | null;
          event_type?: string | null;
          target_date?: string | null;
          priority?: ObjectivePriority;
          target_time?: string | null;
          notes?: string | null;
          metadata?: Json | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      activities: {
        Row: {
          plan_id: string | null;
          id: string;
          user_id: string;
          sport_id: string;
          title: string;
          description: string | null;
          scheduled_date: string;
          completed_date: string | null;
          status: ActivityStatus;
          planned_duration_minutes: number | null;
          actual_duration_minutes: number | null;
          planned_distance_km: number | null;
          actual_distance_km: number | null;
          elevation_gain_m: number | null;
          avg_hr: number | null;
          max_hr: number | null;
          avg_power_watts: number | null;
          avg_pace_per_km: string | null;
          tss: number | null;
          tss_type: "tss" | "rtss" | "stss" | "hrtss" | "rpe" | "estimated" | null;
          rpe: number | null;
          intensity: string | null;
          source: IntegrationProvider;
          external_id: string | null;
          raw_data: Json | null;
          first_viewed_at: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          plan_id?: string | null;
          id?: string;
          user_id: string;
          sport_id: string;
          title: string;
          description?: string | null;
          scheduled_date: string;
          completed_date?: string | null;
          status?: ActivityStatus;
          planned_duration_minutes?: number | null;
          actual_duration_minutes?: number | null;
          planned_distance_km?: number | null;
          actual_distance_km?: number | null;
          elevation_gain_m?: number | null;
          avg_hr?: number | null;
          max_hr?: number | null;
          avg_power_watts?: number | null;
          avg_pace_per_km?: string | null;
          tss?: number | null;
          tss_type?: "tss" | "rtss" | "stss" | "hrtss" | "rpe" | "estimated" | null;
          rpe?: number | null;
          intensity?: string | null;
          source?: IntegrationProvider;
          external_id?: string | null;
          raw_data?: Json | null;
          first_viewed_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          plan_id?: string | null;
          id?: string;
          user_id?: string;
          sport_id?: string;
          title?: string;
          description?: string | null;
          scheduled_date?: string;
          completed_date?: string | null;
          status?: ActivityStatus;
          planned_duration_minutes?: number | null;
          actual_duration_minutes?: number | null;
          planned_distance_km?: number | null;
          actual_distance_km?: number | null;
          elevation_gain_m?: number | null;
          avg_hr?: number | null;
          max_hr?: number | null;
          avg_power_watts?: number | null;
          avg_pace_per_km?: string | null;
          tss?: number | null;
          tss_type?: "tss" | "rtss" | "stss" | "hrtss" | "rpe" | "estimated" | null;
          rpe?: number | null;
          intensity?: string | null;
          source?: IntegrationProvider;
          external_id?: string | null;
          raw_data?: Json | null;
          first_viewed_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      activity_streams: {
        Row: {
          id: string;
          activity_id: string;
          provider: IntegrationProvider;
          data_type: ActivityStreamType;
          values: number[];
          created_at: string;
        };
        Insert: {
          id?: string;
          activity_id: string;
          provider: IntegrationProvider;
          data_type: ActivityStreamType;
          values: number[];
          created_at?: string;
        };
        Update: {
          id?: string;
          activity_id?: string;
          provider?: IntegrationProvider;
          data_type?: ActivityStreamType;
          values?: number[];
          created_at?: string;
        };
        Relationships: [];
      };
      daily_metrics: {
        Row: {
          body_battery_wake: number | null;
          body_battery_high: number | null;
          body_battery_low: number | null;
          avg_stress: number | null;
          steps: number | null;
          recovery_source: string | null;
          id: string;
          user_id: string;
          date: string;
          recovery_score: number | null;
          sleep_score: number | null;
          sleep_duration_minutes: number | null;
          sleep_deep_minutes: number | null;
          sleep_rem_minutes: number | null;
          sleep_light_minutes: number | null;
          sleep_awake_minutes: number | null;
          sleep_start_at: string | null;
          sleep_end_at: string | null;
          sleep_needed_minutes: number | null;
          hrv_ms: number | null;
          resting_hr: number | null;
          respiratory_rate: number | null;
          strain: number | null;
          stress_level: number | null;
          mood: number | null;
          fatigue_level: number | null;
          notes: string | null;
          source: IntegrationProvider;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          body_battery_wake?: number | null;
          body_battery_high?: number | null;
          body_battery_low?: number | null;
          avg_stress?: number | null;
          steps?: number | null;
          recovery_source?: string | null;
          id?: string;
          user_id: string;
          date: string;
          recovery_score?: number | null;
          sleep_score?: number | null;
          sleep_duration_minutes?: number | null;
          sleep_deep_minutes?: number | null;
          sleep_rem_minutes?: number | null;
          sleep_light_minutes?: number | null;
          sleep_awake_minutes?: number | null;
          sleep_start_at?: string | null;
          sleep_end_at?: string | null;
          sleep_needed_minutes?: number | null;
          hrv_ms?: number | null;
          resting_hr?: number | null;
          respiratory_rate?: number | null;
          strain?: number | null;
          stress_level?: number | null;
          mood?: number | null;
          fatigue_level?: number | null;
          notes?: string | null;
          source?: IntegrationProvider;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          body_battery_wake?: number | null;
          body_battery_high?: number | null;
          body_battery_low?: number | null;
          avg_stress?: number | null;
          steps?: number | null;
          recovery_source?: string | null;
          id?: string;
          user_id?: string;
          date?: string;
          recovery_score?: number | null;
          sleep_score?: number | null;
          sleep_duration_minutes?: number | null;
          sleep_deep_minutes?: number | null;
          sleep_rem_minutes?: number | null;
          sleep_light_minutes?: number | null;
          sleep_awake_minutes?: number | null;
          sleep_start_at?: string | null;
          sleep_end_at?: string | null;
          sleep_needed_minutes?: number | null;
          hrv_ms?: number | null;
          resting_hr?: number | null;
          respiratory_rate?: number | null;
          strain?: number | null;
          stress_level?: number | null;
          mood?: number | null;
          fatigue_level?: number | null;
          notes?: string | null;
          source?: IntegrationProvider;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      integrations: {
        Row: {
          id: string;
          user_id: string;
          provider: IntegrationProvider;
          access_token: string;
          refresh_token: string | null;
          token_expires_at: string | null;
          scopes: string[] | null;
          is_active: boolean;
          last_sync_at: string | null;
          sync_errors: Json | null;
          sync_config: Json | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          provider: IntegrationProvider;
          access_token: string;
          refresh_token?: string | null;
          token_expires_at?: string | null;
          scopes?: string[] | null;
          is_active?: boolean;
          last_sync_at?: string | null;
          sync_errors?: Json | null;
          sync_config?: Json | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          provider?: IntegrationProvider;
          access_token?: string;
          refresh_token?: string | null;
          token_expires_at?: string | null;
          scopes?: string[] | null;
          is_active?: boolean;
          last_sync_at?: string | null;
          sync_errors?: Json | null;
          sync_config?: Json | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      integration_preferences: {
        Row: {
          id: string;
          user_id: string;
          data_type: string;
          preferred_provider: IntegrationProvider;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          data_type: string;
          preferred_provider: IntegrationProvider;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          data_type?: string;
          preferred_provider?: IntegrationProvider;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      chat_sessions: {
        Row: {
          id: string;
          user_id: string;
          title: string | null;
          is_archived: boolean;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          title?: string | null;
          is_archived?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          title?: string | null;
          is_archived?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      chat_messages: {
        Row: {
          attachment: Json | null;
          id: string;
          session_id: string;
          role: "user" | "assistant" | "system";
          content: string;
          context_snapshot: Json | null;
          created_at: string;
        };
        Insert: {
          attachment?: Json | null;
          id?: string;
          session_id: string;
          role: "user" | "assistant" | "system";
          content: string;
          context_snapshot?: Json | null;
          created_at?: string;
        };
        Update: {
          attachment?: Json | null;
          id?: string;
          session_id?: string;
          role?: "user" | "assistant" | "system";
          content?: string;
          context_snapshot?: Json | null;
          created_at?: string;
        };
        Relationships: [];
      };
      training_load: {
        Row: {
          id: string;
          user_id: string;
          date: string;
          daily_tss: number;
          atl: number;
          ctl: number;
          tsb: number;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          date: string;
          daily_tss?: number;
          atl?: number;
          ctl?: number;
          tsb?: number;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          date?: string;
          daily_tss?: number;
          atl?: number;
          ctl?: number;
          tsb?: number;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      coach_memories: {
        Row: {
          id: string;
          user_id: string;
          category: CoachMemoryCategory;
          content: string;
          review_at: string | null;
          source_message_id: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          category: CoachMemoryCategory;
          content: string;
          review_at?: string | null;
          source_message_id?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          category?: CoachMemoryCategory;
          content?: string;
          review_at?: string | null;
          updated_at?: string;
        };
        Relationships: [];
      };
      login_attempts: {
        Row: {
          email_hash: string;
          failed_count: number;
          first_failed_at: string;
          locked_until: string | null;
        };
        Insert: {
          email_hash: string;
          failed_count?: number;
          first_failed_at?: string;
          locked_until?: string | null;
        };
        Update: {
          failed_count?: number;
          first_failed_at?: string;
          locked_until?: string | null;
        };
        Relationships: [];
      };
      weather_cache: {
        Row: {
          id: string;
          latitude: number;
          longitude: number;
          cache_type: string;
          data: Json;
          fetched_at: string;
          expires_at: string;
          created_at: string;
        };
        Insert: {
          id?: string;
          latitude: number;
          longitude: number;
          cache_type: string;
          data: Json;
          fetched_at?: string;
          expires_at: string;
          created_at?: string;
        };
        Update: {
          id?: string;
          latitude?: number;
          longitude?: number;
          cache_type?: string;
          data?: Json;
          fetched_at?: string;
          expires_at?: string;
          created_at?: string;
        };
        Relationships: [];
      };
    };
    Views: {
      [_ in never]: never;
    };
    Functions: {
      register_failed_login: {
        Args: { p_email_hash: string };
        Returns: string | null;
      };
      accept_training_plan: {
        Args: { p_message_id: string; p_plan_id: string; p_today: string; p_sessions: Json };
        Returns: number;
      };
      apply_plan_adaptation: {
        Args: { p_message_id: string; p_today: string; p_changes: Json };
        Returns: number;
      };
    };
    Enums: {
      [_ in never]: never;
    };
    CompositeTypes: {
      [_ in never]: never;
    };
  };
}

// Helper types
export type Tables<T extends keyof Database["public"]["Tables"]> =
  Database["public"]["Tables"][T]["Row"];
export type InsertTables<T extends keyof Database["public"]["Tables"]> =
  Database["public"]["Tables"][T]["Insert"];
export type UpdateTables<T extends keyof Database["public"]["Tables"]> =
  Database["public"]["Tables"][T]["Update"];

// Convenience types
export type User = Tables<"users">;
export type PhysiologicalData = Tables<"physiological_data">;
export type Sport = Tables<"sports">;
export type UserSport = Tables<"user_sports">;
export type Objective = Tables<"objectives">;
export type Activity = Tables<"activities">;
export type DailyMetrics = Tables<"daily_metrics">;
export type Integration = Tables<"integrations">;
export type IntegrationPreference = Tables<"integration_preferences">;
export type ChatSession = Tables<"chat_sessions">;
export type ChatMessage = Tables<"chat_messages">;
export type TrainingLoad = Tables<"training_load">;
export type CoachMemory = Tables<"coach_memories">;
export type WeatherCache = Tables<"weather_cache">;
