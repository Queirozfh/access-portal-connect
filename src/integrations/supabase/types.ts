export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.18"
  }
  public: {
    Tables: {
      account_access_grants: {
        Row: {
          access_level: number
          expires_at: string | null
          granted_by: string | null
          reason: string
          source: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          access_level: number
          expires_at?: string | null
          granted_by?: string | null
          reason?: string
          source?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          access_level?: number
          expires_at?: string | null
          granted_by?: string | null
          reason?: string
          source?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      admin_audit_log: {
        Row: {
          action: string
          actor_email: string
          actor_user_id: string | null
          after_data: Json | null
          before_data: Json | null
          created_at: string
          id: number
          reason: string
          target_email: string
          target_user_id: string | null
        }
        ComputedFields: never
        Insert: {
          action: string
          actor_email?: string
          actor_user_id?: string | null
          after_data?: Json | null
          before_data?: Json | null
          created_at?: string
          id?: never
          reason?: string
          target_email?: string
          target_user_id?: string | null
        }
        Update: {
          action?: string
          actor_email?: string
          actor_user_id?: string | null
          after_data?: Json | null
          before_data?: Json | null
          created_at?: string
          id?: never
          reason?: string
          target_email?: string
          target_user_id?: string | null
        }
        Relationships: []
      }
      admin_gate_attempts: {
        Row: {
          attempt_key: string
          attempts: number
          window_started: string
        }
        ComputedFields: never
        Insert: {
          attempt_key: string
          attempts?: number
          window_started?: string
        }
        Update: {
          attempt_key?: string
          attempts?: number
          window_started?: string
        }
        Relationships: []
      }
      admin_password_credentials: {
        Row: {
          created_at: string
          password_hash: string
          recovery_hash: string | null
          session_version: number
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          password_hash: string
          recovery_hash?: string | null
          session_version?: number
          user_id: string
        }
        Update: {
          created_at?: string
          password_hash?: string
          recovery_hash?: string | null
          session_version?: number
          user_id?: string
        }
        Relationships: []
      }
      admin_recovery_snapshots: {
        Row: {
          action: string
          created_at: string
          created_by: string | null
          expires_at: string
          id: string
          reason: string
          restored_at: string | null
          state_snapshot: NonNullable<Json>
          target_email: string
          target_user_id: string
        }
        ComputedFields: never
        Insert: {
          action: string
          created_at?: string
          created_by?: string | null
          expires_at?: string
          id?: string
          reason?: string
          restored_at?: string | null
          state_snapshot: NonNullable<Json>
          target_email?: string
          target_user_id: string
        }
        Update: {
          action?: string
          created_at?: string
          created_by?: string | null
          expires_at?: string
          id?: string
          reason?: string
          restored_at?: string | null
          state_snapshot?: NonNullable<Json>
          target_email?: string
          target_user_id?: string
        }
        Relationships: []
      }
      admin_unlock_sessions: {
        Row: {
          auth_session_hash: string
          created_at: string
          expires_at: string
          session_version: number
          token_hash: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          auth_session_hash: string
          created_at?: string
          expires_at: string
          session_version: number
          token_hash: string
          user_id: string
        }
        Update: {
          auth_session_hash?: string
          created_at?: string
          expires_at?: string
          session_version?: number
          token_hash?: string
          user_id?: string
        }
        Relationships: []
      }
      ai_account_access: {
        Row: {
          enabled: boolean
          user_id: string
        }
        ComputedFields: never
        Insert: {
          enabled?: boolean
          user_id: string
        }
        Update: {
          enabled?: boolean
          user_id?: string
        }
        Relationships: []
      }
      ai_monthly_usage: {
        Row: {
          month: string
          used: number
          user_id: string
        }
        ComputedFields: never
        Insert: {
          month: string
          used?: number
          user_id: string
        }
        Update: {
          month?: string
          used?: number
          user_id?: string
        }
        Relationships: []
      }
      app_state: {
        Row: {
          id: string
          json: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          id: string
          json: string
          updated_at?: string
        }
        Update: {
          id?: string
          json?: string
          updated_at?: string
        }
        Relationships: []
      }
      app_state_daily_backup: {
        Row: {
          account_id: string
          backup_date: string
          created_at: string
          json: string
        }
        ComputedFields: never
        Insert: {
          account_id: string
          backup_date: string
          created_at?: string
          json: string
        }
        Update: {
          account_id?: string
          backup_date?: string
          created_at?: string
          json?: string
        }
        Relationships: [
          {
            foreignKeyName: "app_state_daily_backup_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "app_state"
            referencedColumns: ["id"]
          },
        ]
      }
      app_state_history: {
        Row: {
          account_id: string
          archived_at: string
          id: number
          json: string
          saved_at: string
        }
        ComputedFields: never
        Insert: {
          account_id: string
          archived_at?: string
          id?: never
          json: string
          saved_at: string
        }
        Update: {
          account_id?: string
          archived_at?: string
          id?: never
          json?: string
          saved_at?: string
        }
        Relationships: []
      }
      auth_attempt_limits: {
        Row: {
          attempts: number
          ip_hash: string
          kind: string
          window_started: string
        }
        ComputedFields: never
        Insert: {
          attempts: number
          ip_hash: string
          kind: string
          window_started: string
        }
        Update: {
          attempts?: number
          ip_hash?: string
          kind?: string
          window_started?: string
        }
        Relationships: []
      }
      business_workspace_admin_audit: {
        Row: {
          actor_email: string
          actor_user_id: string | null
          after_data: Json | null
          before_data: Json | null
          event: string
          id: number
          occurred_at: string
          reason: string
          target_email: string
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          actor_email?: string
          actor_user_id?: string | null
          after_data?: Json | null
          before_data?: Json | null
          event: string
          id?: never
          occurred_at?: string
          reason?: string
          target_email?: string
          workspace_id: string
        }
        Update: {
          actor_email?: string
          actor_user_id?: string | null
          after_data?: Json | null
          before_data?: Json | null
          event?: string
          id?: never
          occurred_at?: string
          reason?: string
          target_email?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "business_workspace_admin_audit_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "business_workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      business_workspace_change_log: {
        Row: {
          action: string
          actor_email: string
          actor_user_id: string | null
          change_summary: NonNullable<Json>
          changed_at: string
          id: number
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          action?: string
          actor_email?: string
          actor_user_id?: string | null
          change_summary?: NonNullable<Json>
          changed_at?: string
          id?: never
          workspace_id: string
        }
        Update: {
          action?: string
          actor_email?: string
          actor_user_id?: string | null
          change_summary?: NonNullable<Json>
          changed_at?: string
          id?: never
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "business_workspace_change_log_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "business_workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      business_workspace_daily_backups: {
        Row: {
          backup_date: string
          created_at: string
          json: string
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          backup_date: string
          created_at?: string
          json: string
          workspace_id: string
        }
        Update: {
          backup_date?: string
          created_at?: string
          json?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "business_workspace_daily_backups_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "business_workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      business_workspace_invitations: {
        Row: {
          created_at: string
          created_by: string
          expires_at: string
          id: string
          invited_email: string
          responded_at: string | null
          role: string
          status: string
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by: string
          expires_at: string
          id?: string
          invited_email: string
          responded_at?: string | null
          role: string
          status?: string
          workspace_id: string
        }
        Update: {
          created_at?: string
          created_by?: string
          expires_at?: string
          id?: string
          invited_email?: string
          responded_at?: string | null
          role?: string
          status?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "business_workspace_invitations_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "business_workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      business_workspace_members: {
        Row: {
          created_at: string
          role: string
          user_id: string
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          role: string
          user_id: string
          workspace_id: string
        }
        Update: {
          created_at?: string
          role?: string
          user_id?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "business_workspace_members_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "business_workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      business_workspace_state: {
        Row: {
          json: string
          updated_at: string
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          json?: string
          updated_at?: string
          workspace_id: string
        }
        Update: {
          json?: string
          updated_at?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "business_workspace_state_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: true
            referencedRelation: "business_workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      business_workspace_state_history: {
        Row: {
          archived_at: string
          id: number
          json: string
          saved_at: string
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          archived_at?: string
          id?: never
          json: string
          saved_at: string
          workspace_id: string
        }
        Update: {
          archived_at?: string
          id?: never
          json?: string
          saved_at?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "business_workspace_state_history_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "business_workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      business_workspaces: {
        Row: {
          created_at: string
          id: string
          name: string
          owner_user_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          name: string
          owner_user_id: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          id?: string
          name?: string
          owner_user_id?: string
          updated_at?: string
        }
        Relationships: []
      }
      financial_entries: {
        Row: {
          amount: number | null
          category: string | null
          entry_data: NonNullable<Json>
          entry_id: string
          entry_kind: string
          month_key: string | null
          paid_amount: number | null
          person: string | null
          profile: string
          projected_at: string
          scope_id: string
          scope_type: string
        }
        ComputedFields: never
        Insert: {
          amount?: number | null
          category?: string | null
          entry_data: NonNullable<Json>
          entry_id: string
          entry_kind?: string
          month_key?: string | null
          paid_amount?: number | null
          person?: string | null
          profile: string
          projected_at?: string
          scope_id: string
          scope_type: string
        }
        Update: {
          amount?: number | null
          category?: string | null
          entry_data?: NonNullable<Json>
          entry_id?: string
          entry_kind?: string
          month_key?: string | null
          paid_amount?: number | null
          person?: string | null
          profile?: string
          projected_at?: string
          scope_id?: string
          scope_type?: string
        }
        Relationships: []
      }
      financial_payment_events: {
        Row: {
          amount: number | null
          entry_id: string | null
          happened_at: string | null
          month_key: string | null
          payment_data: NonNullable<Json>
          payment_id: string
          payment_kind: string
          profile: string
          projected_at: string
          scope_id: string
          scope_type: string
        }
        ComputedFields: never
        Insert: {
          amount?: number | null
          entry_id?: string | null
          happened_at?: string | null
          month_key?: string | null
          payment_data: NonNullable<Json>
          payment_id: string
          payment_kind: string
          profile: string
          projected_at?: string
          scope_id: string
          scope_type: string
        }
        Update: {
          amount?: number | null
          entry_id?: string | null
          happened_at?: string | null
          month_key?: string | null
          payment_data?: NonNullable<Json>
          payment_id?: string
          payment_kind?: string
          profile?: string
          projected_at?: string
          scope_id?: string
          scope_type?: string
        }
        Relationships: []
      }
      hub_ibge_requests: {
        Row: {
          index_id: string
          request_id: number
          requested_at: string
        }
        ComputedFields: never
        Insert: {
          index_id: string
          request_id: number
          requested_at: string
        }
        Update: {
          index_id?: string
          request_id?: number
          requested_at?: string
        }
        Relationships: []
      }
      hub_index_health: {
        Row: {
          checked_at: string
          index_id: string
          last_channel: string | null
          last_competence: string | null
          last_success_at: string | null
          ok: boolean
        }
        ComputedFields: never
        Insert: {
          checked_at: string
          index_id: string
          last_channel?: string | null
          last_competence?: string | null
          last_success_at?: string | null
          ok: boolean
        }
        Update: {
          checked_at?: string
          index_id?: string
          last_channel?: string | null
          last_competence?: string | null
          last_success_at?: string | null
          ok?: boolean
        }
        Relationships: []
      }
      hub_ipca_request: {
        Row: {
          request_id: number | null
          requested_at: string | null
          singleton: boolean
        }
        ComputedFields: never
        Insert: {
          request_id?: number | null
          requested_at?: string | null
          singleton?: boolean
        }
        Update: {
          request_id?: number | null
          requested_at?: string | null
          singleton?: boolean
        }
        Relationships: []
      }
      hub_settings_versions: {
        Row: {
          actor_email: string
          created_at: string
          created_by: string
          id: number
          previous_version: number
          restored_from: number | null
          settings: NonNullable<Json>
          uad_effective_on: string | null
        }
        ComputedFields: never
        Insert: {
          actor_email: string
          created_at?: string
          created_by: string
          id?: never
          previous_version: number
          restored_from?: number | null
          settings: NonNullable<Json>
          uad_effective_on?: string | null
        }
        Update: {
          actor_email?: string
          created_at?: string
          created_by?: string
          id?: never
          previous_version?: number
          restored_from?: number | null
          settings?: NonNullable<Json>
          uad_effective_on?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "hub_settings_versions_restored_from_fkey"
            columns: ["restored_from"]
            isOneToOne: false
            referencedRelation: "hub_settings_versions"
            referencedColumns: ["id"]
          },
        ]
      }
      hub_sgs_requests: {
        Row: {
          channel: string
          request_id: number
          requested_at: string
          series_code: number
        }
        ComputedFields: never
        Insert: {
          channel: string
          request_id: number
          requested_at: string
          series_code: number
        }
        Update: {
          channel?: string
          request_id?: number
          requested_at?: string
          series_code?: number
        }
        Relationships: []
      }
      payment_orders: {
        Row: {
          access_level: number
          amount_cents: number
          applied_expires_at: string | null
          auth_synced_at: string | null
          capture_method: string | null
          checkout_url: string | null
          created_at: string
          duration_days: number
          id: string
          invoice_slug: string | null
          order_nsu: string
          paid_amount_cents: number | null
          paid_at: string | null
          plan_id: string
          plan_name: string
          provider_checked_at: string | null
          status: string
          transaction_nsu: string | null
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          access_level: number
          amount_cents: number
          applied_expires_at?: string | null
          auth_synced_at?: string | null
          capture_method?: string | null
          checkout_url?: string | null
          created_at?: string
          duration_days: number
          id?: string
          invoice_slug?: string | null
          order_nsu: string
          paid_amount_cents?: number | null
          paid_at?: string | null
          plan_id: string
          plan_name: string
          provider_checked_at?: string | null
          status?: string
          transaction_nsu?: string | null
          updated_at?: string
          user_id: string
        }
        Update: {
          access_level?: number
          amount_cents?: number
          applied_expires_at?: string | null
          auth_synced_at?: string | null
          capture_method?: string | null
          checkout_url?: string | null
          created_at?: string
          duration_days?: number
          id?: string
          invoice_slug?: string | null
          order_nsu?: string
          paid_amount_cents?: number | null
          paid_at?: string | null
          plan_id?: string
          plan_name?: string
          provider_checked_at?: string | null
          status?: string
          transaction_nsu?: string | null
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "payment_orders_plan_id_fkey"
            columns: ["plan_id"]
            isOneToOne: false
            referencedRelation: "subscription_plans"
            referencedColumns: ["id"]
          },
        ]
      }
      provisional_access_grants: {
        Row: {
          granted_at: string
          id: string
          payment_order_id: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          granted_at?: string
          id?: string
          payment_order_id: string
          user_id: string
        }
        Update: {
          granted_at?: string
          id?: string
          payment_order_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "provisional_access_grants_payment_order_id_fkey"
            columns: ["payment_order_id"]
            isOneToOne: true
            referencedRelation: "payment_orders"
            referencedColumns: ["id"]
          },
        ]
      }
      security_access_events: {
        Row: {
          created_at: string
          event: string
          id: number
          ip_hash: string
          request_path: string
          user_id: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          event: string
          id?: never
          ip_hash: string
          request_path: string
          user_id?: string | null
        }
        Update: {
          created_at?: string
          event?: string
          id?: never
          ip_hash?: string
          request_path?: string
          user_id?: string | null
        }
        Relationships: []
      }
      subscription_plan_versions: {
        Row: {
          change_type: string
          changed_by: string | null
          created_at: string
          id: number
          plan_id: string
          snapshot: NonNullable<Json>
          version_number: number
        }
        ComputedFields: never
        Insert: {
          change_type: string
          changed_by?: string | null
          created_at?: string
          id?: never
          plan_id: string
          snapshot: NonNullable<Json>
          version_number: number
        }
        Update: {
          change_type?: string
          changed_by?: string | null
          created_at?: string
          id?: never
          plan_id?: string
          snapshot?: NonNullable<Json>
          version_number?: number
        }
        Relationships: []
      }
      subscription_plans: {
        Row: {
          access_level: number
          created_at: string
          description: string
          duration_days: number
          id: string
          is_active: boolean
          is_free: boolean
          member_limit: number
          name: string
          price_cents: number
          slug: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          access_level?: number
          created_at?: string
          description?: string
          duration_days: number
          id?: string
          is_active?: boolean
          is_free?: boolean
          member_limit?: number
          name: string
          price_cents?: number
          slug: string
          updated_at?: string
        }
        Update: {
          access_level?: number
          created_at?: string
          description?: string
          duration_days?: number
          id?: string
          is_active?: boolean
          is_free?: boolean
          member_limit?: number
          name?: string
          price_cents?: number
          slug?: string
          updated_at?: string
        }
        Relationships: []
      }
      user_roles: {
        Row: {
          id: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        ComputedFields: never
        Insert: {
          id?: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        Update: {
          id?: string
          role?: Database["public"]["Enums"]["app_role"]
          user_id?: string
        }
        Relationships: []
      }
      user_subscriptions: {
        Row: {
          access_level_override: number | null
          created_at: string
          expires_at: string | null
          pending_plan_id: string | null
          pending_requested_at: string | null
          plan_id: string | null
          started_at: string | null
          status: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          access_level_override?: number | null
          created_at?: string
          expires_at?: string | null
          pending_plan_id?: string | null
          pending_requested_at?: string | null
          plan_id?: string | null
          started_at?: string | null
          status?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          access_level_override?: number | null
          created_at?: string
          expires_at?: string | null
          pending_plan_id?: string | null
          pending_requested_at?: string | null
          plan_id?: string | null
          started_at?: string | null
          status?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "user_subscriptions_pending_plan_id_fkey"
            columns: ["pending_plan_id"]
            isOneToOne: false
            referencedRelation: "subscription_plans"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "user_subscriptions_plan_id_fkey"
            columns: ["plan_id"]
            isOneToOne: false
            referencedRelation: "subscription_plans"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      accept_business_workspace_invitation: {
        Args: { p_email: string; p_invitation_id: string; p_user_id: string }
        Returns: string
      }
      backfill_financial_projection: {
        Args: {
          p_after_id?: string
          p_batch_size?: number
          p_scope_type: string
        }
        Returns: {
          has_more: boolean
          next_cursor: string
          processed: number
        }[]
      }
      business_owner_has_active_level_five: {
        Args: { p_owner: string }
        Returns: boolean
      }
      business_owner_has_admin_level_five_grant: {
        Args: { p_owner: string }
        Returns: boolean
      }
      can_export_financial_state: {
        Args: { p_user_id: string }
        Returns: boolean
      }
      confirm_infinitepay_payment: {
        Args: {
          p_amount_cents: number
          p_capture_method: string
          p_invoice_slug: string
          p_order_nsu: string
          p_paid_amount_cents: number
          p_transaction_nsu: string
        }
        Returns: {
          access_level: number
          already_paid: boolean
          expires_at: string
          plan_id: string
          user_id: string
        }[]
      }
      consume_admin_gate_attempt: {
        Args: { p_key: string; p_limit: number; p_window_seconds: number }
        Returns: boolean
      }
      consume_auth_attempt: {
        Args: { p_ip_hash: string; p_kind: string }
        Returns: boolean
      }
      create_business_workspace: {
        Args: {
          p_initial_state: string
          p_member_limit: number
          p_name: string
          p_owner: string
        }
        Returns: string
      }
      create_daily_business_workspace_backup: {
        Args: { p_workspace_id: string }
        Returns: boolean
      }
      create_daily_financial_backup: {
        Args: Record<PropertyKey, never>
        Returns: undefined
      }
      financial_access_context: { Args: { p_user_id: string }; Returns: Json }
      financial_access_context_many: {
        Args: { p_user_ids: string[] }
        Returns: Json
      }
      has_role: {
        Args: {
          _role: Database["public"]["Enums"]["app_role"]
          _user_id: string
        }
        Returns: boolean
      }
      invite_business_workspace_member: {
        Args: {
          p_actor: string
          p_email: string
          p_role: string
          p_workspace_id: string
        }
        Returns: string
      }
      list_daily_financial_backups: {
        Args: Record<PropertyKey, never>
        Returns: {
          backup_date: string
          created_at: string
        }[]
      }
      project_financial_state: {
        Args: {
          p_profile: string
          p_scope_id: string
          p_scope_type: string
          p_state: Json
        }
        Returns: undefined
      }
      read_official_ibge: {
        Args: { p_force?: boolean; p_index: string }
        Returns: Json
      }
      read_official_ipca: { Args: { p_force?: boolean }; Returns: Json }
      read_official_sgs: {
        Args: { p_channel: string; p_force?: boolean; p_series: number }
        Returns: Json
      }
      record_hub_index_check: {
        Args: {
          p_channel: string
          p_checked_at: string
          p_competence: string
          p_index_id: string
        }
        Returns: undefined
      }
      reserve_ai_use: { Args: { p_user_id: string }; Returns: Json }
      reset_auth_attempt: {
        Args: { p_ip_hash: string; p_kind: string }
        Returns: undefined
      }
      restore_daily_financial_backup: {
        Args: { p_backup_date: string }
        Returns: boolean
      }
      restore_financial_state: {
        Args: { p_history_id: number }
        Returns: boolean
      }
      save_business_workspace_state_with_audit: {
        Args: {
          p_actor_email: string
          p_actor_user_id: string
          p_change_summary: Json
          p_expected_updated_at: string
          p_json: string
          p_workspace_id: string
        }
        Returns: {
          saved: boolean
          updated_at: string
        }[]
      }
      search_admin_access_users: {
        Args: {
          p_access_level?: number
          p_access_status?: string
          p_expires_from?: string
          p_expires_to?: string
          p_page?: number
          p_per_page?: number
          p_plan_id?: string
          p_profile?: string
          p_search?: string
        }
        Returns: {
          total_count: number
          user_data: Json
        }[]
      }
      search_legal_admin_accounts: {
        Args: { p_offset: number; p_query: string }
        Returns: {
          banned_until: string
          email: string
          grant_details: Json
          has_grant: boolean
          id: string
          name: string
        }[]
      }
      try_grant_provisional_access: {
        Args: { p_payment_order_id: string; p_user_id: string }
        Returns: {
          granted: boolean
          granted_at: string
          next_eligible_at: string
        }[]
      }
    }
    Enums: {
      app_role: "admin" | "user"
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {
      app_role: ["admin", "user"],
    },
  },
} as const
