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
    PostgrestVersion: "14.5"
  }
  graphql_public: {
    Tables: {
      [_ in never]: never
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      graphql: {
        Args: {
          extensions?: Json
          operationName?: string
          query?: string
          variables?: Json
        }
        Returns: Json
      }
    }
    Enums: {
      [_ in never]: never
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
  public: {
    Tables: {
      academies: {
        Row: {
          agreement_notes: string | null
          agreement_starts_on: string | null
          allow_public_offers: boolean
          brand_color: string | null
          commission_pct: number | null
          cover_path: string | null
          created_at: string
          description: string | null
          fixed_fee_amount: number | null
          fixed_fee_currency: string | null
          fixed_fee_period: string | null
          id: string
          included_free_classes: string | null
          logo_path: string | null
          name: string
          owner_id: string | null
          payout_country: string | null
          pending_changes: Json | null
          pending_changes_rejection: string | null
          policies_url: string | null
          slug: string
          status: Database["public"]["Enums"]["academy_status"]
          tagline: string | null
          updated_at: string
          website: string | null
        }
        ComputedFields: never
        Insert: {
          agreement_notes?: string | null
          agreement_starts_on?: string | null
          allow_public_offers?: boolean
          brand_color?: string | null
          commission_pct?: number | null
          cover_path?: string | null
          created_at?: string
          description?: string | null
          fixed_fee_amount?: number | null
          fixed_fee_currency?: string | null
          fixed_fee_period?: string | null
          id?: string
          included_free_classes?: string | null
          logo_path?: string | null
          name: string
          owner_id?: string | null
          payout_country?: string | null
          pending_changes?: Json | null
          pending_changes_rejection?: string | null
          policies_url?: string | null
          slug: string
          status?: Database["public"]["Enums"]["academy_status"]
          tagline?: string | null
          updated_at?: string
          website?: string | null
        }
        Update: {
          agreement_notes?: string | null
          agreement_starts_on?: string | null
          allow_public_offers?: boolean
          brand_color?: string | null
          commission_pct?: number | null
          cover_path?: string | null
          created_at?: string
          description?: string | null
          fixed_fee_amount?: number | null
          fixed_fee_currency?: string | null
          fixed_fee_period?: string | null
          id?: string
          included_free_classes?: string | null
          logo_path?: string | null
          name?: string
          owner_id?: string | null
          payout_country?: string | null
          pending_changes?: Json | null
          pending_changes_rejection?: string | null
          policies_url?: string | null
          slug?: string
          status?: Database["public"]["Enums"]["academy_status"]
          tagline?: string | null
          updated_at?: string
          website?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "academies_owner_id_fkey"
            columns: ["owner_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      academy_announcements: {
        Row: {
          academy_id: string
          audience: string
          body: string
          created_at: string
          created_by: string | null
          expires_on: string | null
          id: string
          title: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          academy_id: string
          audience: string
          body: string
          created_at?: string
          created_by?: string | null
          expires_on?: string | null
          id?: string
          title: string
          updated_at?: string
        }
        Update: {
          academy_id?: string
          audience?: string
          body?: string
          created_at?: string
          created_by?: string | null
          expires_on?: string | null
          id?: string
          title?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "academy_announcements_academy_id_fkey"
            columns: ["academy_id"]
            isOneToOne: false
            referencedRelation: "academies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "academy_announcements_academy_id_fkey"
            columns: ["academy_id"]
            isOneToOne: false
            referencedRelation: "academies_public"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "academy_announcements_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      academy_groups: {
        Row: {
          academy_id: string
          created_at: string
          id: string
          name: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          academy_id: string
          created_at?: string
          id?: string
          name: string
          updated_at?: string
        }
        Update: {
          academy_id?: string
          created_at?: string
          id?: string
          name?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "academy_groups_academy_id_fkey"
            columns: ["academy_id"]
            isOneToOne: false
            referencedRelation: "academies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "academy_groups_academy_id_fkey"
            columns: ["academy_id"]
            isOneToOne: false
            referencedRelation: "academies_public"
            referencedColumns: ["id"]
          },
        ]
      }
      academy_members: {
        Row: {
          academy_id: string
          accepted_at: string | null
          created_at: string
          display_name: string | null
          email: string
          group_id: string | null
          id: string
          invited_at: string
          paquete: Json | null
          profile_id: string | null
          role: string
          status: string
          token: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          academy_id: string
          accepted_at?: string | null
          created_at?: string
          display_name?: string | null
          email: string
          group_id?: string | null
          id?: string
          invited_at?: string
          paquete?: Json | null
          profile_id?: string | null
          role: string
          status?: string
          token?: string
          updated_at?: string
        }
        Update: {
          academy_id?: string
          accepted_at?: string | null
          created_at?: string
          display_name?: string | null
          email?: string
          group_id?: string | null
          id?: string
          invited_at?: string
          paquete?: Json | null
          profile_id?: string | null
          role?: string
          status?: string
          token?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "academy_members_academy_id_fkey"
            columns: ["academy_id"]
            isOneToOne: false
            referencedRelation: "academies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "academy_members_academy_id_fkey"
            columns: ["academy_id"]
            isOneToOne: false
            referencedRelation: "academies_public"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "academy_members_group_id_fkey"
            columns: ["group_id"]
            isOneToOne: false
            referencedRelation: "academy_groups"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "academy_members_profile_id_fkey"
            columns: ["profile_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      account_deletion_requests: {
        Row: {
          cancelled_at: string | null
          completed_at: string | null
          last_check_at: string | null
          last_error: string | null
          pending_snapshot: NonNullable<Json>
          prev_active_products: string[]
          prev_approval:
            | Database["public"]["Enums"]["tutor_approval_status"]
            | null
          requested_at: string
          status: Database["public"]["Enums"]["account_deletion_request_status"]
          user_id: string
        }
        ComputedFields: never
        Insert: {
          cancelled_at?: string | null
          completed_at?: string | null
          last_check_at?: string | null
          last_error?: string | null
          pending_snapshot?: NonNullable<Json>
          prev_active_products?: string[]
          prev_approval?:
            | Database["public"]["Enums"]["tutor_approval_status"]
            | null
          requested_at?: string
          status?: Database["public"]["Enums"]["account_deletion_request_status"]
          user_id: string
        }
        Update: {
          cancelled_at?: string | null
          completed_at?: string | null
          last_check_at?: string | null
          last_error?: string | null
          pending_snapshot?: NonNullable<Json>
          prev_active_products?: string[]
          prev_approval?:
            | Database["public"]["Enums"]["tutor_approval_status"]
            | null
          requested_at?: string
          status?: Database["public"]["Enums"]["account_deletion_request_status"]
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "account_deletion_requests_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: true
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      account_deletions: {
        Row: {
          deleted_at: string
          roles: string[]
          summary: NonNullable<Json>
          user_id: string
        }
        ComputedFields: never
        Insert: {
          deleted_at?: string
          roles?: string[]
          summary?: NonNullable<Json>
          user_id: string
        }
        Update: {
          deleted_at?: string
          roles?: string[]
          summary?: NonNullable<Json>
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "account_deletions_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: true
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      account_suspensions: {
        Row: {
          had_tutor_role: boolean
          lifted_at: string | null
          lifted_by: string | null
          prev_approval:
            | Database["public"]["Enums"]["tutor_approval_status"]
            | null
          reason: string | null
          report_id: string | null
          suspended_at: string
          suspended_by: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          had_tutor_role?: boolean
          lifted_at?: string | null
          lifted_by?: string | null
          prev_approval?:
            | Database["public"]["Enums"]["tutor_approval_status"]
            | null
          reason?: string | null
          report_id?: string | null
          suspended_at?: string
          suspended_by?: string | null
          user_id: string
        }
        Update: {
          had_tutor_role?: boolean
          lifted_at?: string | null
          lifted_by?: string | null
          prev_approval?:
            | Database["public"]["Enums"]["tutor_approval_status"]
            | null
          reason?: string | null
          report_id?: string | null
          suspended_at?: string
          suspended_by?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "account_suspensions_lifted_by_fkey"
            columns: ["lifted_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "account_suspensions_report_id_fkey"
            columns: ["report_id"]
            isOneToOne: false
            referencedRelation: "conversation_reports"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "account_suspensions_suspended_by_fkey"
            columns: ["suspended_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "account_suspensions_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: true
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      alert_acks: {
        Row: {
          acked_at: string
          acked_by: string
          entity_id: string
          kind: string
          note: string | null
        }
        ComputedFields: never
        Insert: {
          acked_at?: string
          acked_by: string
          entity_id: string
          kind: string
          note?: string | null
        }
        Update: {
          acked_at?: string
          acked_by?: string
          entity_id?: string
          kind?: string
          note?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "alert_acks_acked_by_fkey"
            columns: ["acked_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      availability_exceptions: {
        Row: {
          created_at: string
          date: string
          end_time: string | null
          id: string
          reason: string | null
          start_time: string | null
          tutor_id: string
          type: Database["public"]["Enums"]["availability_exception_type"]
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          date: string
          end_time?: string | null
          id?: string
          reason?: string | null
          start_time?: string | null
          tutor_id: string
          type: Database["public"]["Enums"]["availability_exception_type"]
        }
        Update: {
          created_at?: string
          date?: string
          end_time?: string | null
          id?: string
          reason?: string | null
          start_time?: string | null
          tutor_id?: string
          type?: Database["public"]["Enums"]["availability_exception_type"]
        }
        Relationships: [
          {
            foreignKeyName: "availability_exceptions_tutor_id_fkey"
            columns: ["tutor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      availability_requests: {
        Row: {
          academy_id: string
          created_at: string
          date: string
          decided_at: string | null
          decided_by: string | null
          decision_reason: string | null
          end_time: string | null
          exception_id: string | null
          id: string
          reason: string | null
          start_time: string | null
          status: string
          tutor_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          academy_id: string
          created_at?: string
          date: string
          decided_at?: string | null
          decided_by?: string | null
          decision_reason?: string | null
          end_time?: string | null
          exception_id?: string | null
          id?: string
          reason?: string | null
          start_time?: string | null
          status?: string
          tutor_id: string
          updated_at?: string
        }
        Update: {
          academy_id?: string
          created_at?: string
          date?: string
          decided_at?: string | null
          decided_by?: string | null
          decision_reason?: string | null
          end_time?: string | null
          exception_id?: string | null
          id?: string
          reason?: string | null
          start_time?: string | null
          status?: string
          tutor_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "availability_requests_academy_id_fkey"
            columns: ["academy_id"]
            isOneToOne: false
            referencedRelation: "academies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "availability_requests_academy_id_fkey"
            columns: ["academy_id"]
            isOneToOne: false
            referencedRelation: "academies_public"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "availability_requests_decided_by_fkey"
            columns: ["decided_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "availability_requests_exception_id_fkey"
            columns: ["exception_id"]
            isOneToOne: false
            referencedRelation: "availability_exceptions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "availability_requests_tutor_id_fkey"
            columns: ["tutor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      availability_rules: {
        Row: {
          created_at: string
          end_time: string
          id: string
          is_active: boolean
          start_time: string
          tutor_id: string
          updated_at: string
          weekday: number
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          end_time: string
          id?: string
          is_active?: boolean
          start_time: string
          tutor_id: string
          updated_at?: string
          weekday: number
        }
        Update: {
          created_at?: string
          end_time?: string
          id?: string
          is_active?: boolean
          start_time?: string
          tutor_id?: string
          updated_at?: string
          weekday?: number
        }
        Relationships: [
          {
            foreignKeyName: "availability_rules_tutor_id_fkey"
            columns: ["tutor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      bookings: {
        Row: {
          academy_id: string | null
          booking_ref: string | null
          cancel_reason: string | null
          cancellation_policy: Json | null
          cancelled_at: string | null
          cancelled_by: string | null
          completed_at: string | null
          created_at: string
          currency: string
          id: string
          mandatory: boolean
          needs_reassignment: boolean
          num_sessions: number
          order_id: string | null
          payee_country: string | null
          payer_country: string | null
          pricing_model: Database["public"]["Enums"]["pricing_model"]
          product_id: string
          reassigned_from: string | null
          sacado_at: string | null
          sacado_por_admin_at: string | null
          session_duration_min: number
          status: Database["public"]["Enums"]["booking_status"]
          student_id: string
          subtotal_amount: number
          tier_split_pct: number
          total_amount: number
          tutor_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          academy_id?: string | null
          booking_ref?: string | null
          cancel_reason?: string | null
          cancellation_policy?: Json | null
          cancelled_at?: string | null
          cancelled_by?: string | null
          completed_at?: string | null
          created_at?: string
          currency: string
          id?: string
          mandatory?: boolean
          needs_reassignment?: boolean
          num_sessions: number
          order_id?: string | null
          payee_country?: string | null
          payer_country?: string | null
          pricing_model: Database["public"]["Enums"]["pricing_model"]
          product_id: string
          reassigned_from?: string | null
          sacado_at?: string | null
          sacado_por_admin_at?: string | null
          session_duration_min: number
          status?: Database["public"]["Enums"]["booking_status"]
          student_id: string
          subtotal_amount: number
          tier_split_pct: number
          total_amount: number
          tutor_id: string
          updated_at?: string
        }
        Update: {
          academy_id?: string | null
          booking_ref?: string | null
          cancel_reason?: string | null
          cancellation_policy?: Json | null
          cancelled_at?: string | null
          cancelled_by?: string | null
          completed_at?: string | null
          created_at?: string
          currency?: string
          id?: string
          mandatory?: boolean
          needs_reassignment?: boolean
          num_sessions?: number
          order_id?: string | null
          payee_country?: string | null
          payer_country?: string | null
          pricing_model?: Database["public"]["Enums"]["pricing_model"]
          product_id?: string
          reassigned_from?: string | null
          sacado_at?: string | null
          sacado_por_admin_at?: string | null
          session_duration_min?: number
          status?: Database["public"]["Enums"]["booking_status"]
          student_id?: string
          subtotal_amount?: number
          tier_split_pct?: number
          total_amount?: number
          tutor_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "bookings_academy_id_fkey"
            columns: ["academy_id"]
            isOneToOne: false
            referencedRelation: "academies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "bookings_academy_id_fkey"
            columns: ["academy_id"]
            isOneToOne: false
            referencedRelation: "academies_public"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "bookings_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "bookings_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "bookings_student_id_fkey"
            columns: ["student_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "bookings_tutor_id_fkey"
            columns: ["tutor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      calendar_feed_tokens: {
        Row: {
          created_at: string
          last_seen_at: string | null
          token: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          last_seen_at?: string | null
          token: string
          user_id: string
        }
        Update: {
          created_at?: string
          last_seen_at?: string | null
          token?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "calendar_feed_tokens_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: true
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      categories: {
        Row: {
          created_at: string
          description: string | null
          icon: string | null
          id: string
          is_active: boolean
          name: string
          slug: string
          sort_order: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          description?: string | null
          icon?: string | null
          id?: string
          is_active?: boolean
          name: string
          slug: string
          sort_order?: number
          updated_at?: string
        }
        Update: {
          created_at?: string
          description?: string | null
          icon?: string | null
          id?: string
          is_active?: boolean
          name?: string
          slug?: string
          sort_order?: number
          updated_at?: string
        }
        Relationships: []
      }
      class_proposals: {
        Row: {
          booking_id: string | null
          conversation_id: string
          created_at: string
          id: string
          note: string | null
          product_id: string
          request_id: string | null
          start_at: string
          status: string
          student_id: string
          tutor_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          booking_id?: string | null
          conversation_id: string
          created_at?: string
          id?: string
          note?: string | null
          product_id: string
          request_id?: string | null
          start_at: string
          status?: string
          student_id: string
          tutor_id: string
          updated_at?: string
        }
        Update: {
          booking_id?: string | null
          conversation_id?: string
          created_at?: string
          id?: string
          note?: string | null
          product_id?: string
          request_id?: string | null
          start_at?: string
          status?: string
          student_id?: string
          tutor_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "class_proposals_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: false
            referencedRelation: "bookings"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "class_proposals_conversation_id_fkey"
            columns: ["conversation_id"]
            isOneToOne: false
            referencedRelation: "conversations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "class_proposals_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "class_proposals_request_id_fkey"
            columns: ["request_id"]
            isOneToOne: false
            referencedRelation: "class_requests"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "class_proposals_student_id_fkey"
            columns: ["student_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "class_proposals_tutor_id_fkey"
            columns: ["tutor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      class_requests: {
        Row: {
          category_id: string
          closed_at: string | null
          created_at: string
          detail: string | null
          expires_at: string
          goal: string
          id: string
          needed_by: string | null
          removed_reason: string | null
          slots: NonNullable<Json>
          status: string
          student_id: string
          timezone: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          category_id: string
          closed_at?: string | null
          created_at?: string
          detail?: string | null
          expires_at: string
          goal: string
          id?: string
          needed_by?: string | null
          removed_reason?: string | null
          slots: NonNullable<Json>
          status?: string
          student_id: string
          timezone: string
          updated_at?: string
        }
        Update: {
          category_id?: string
          closed_at?: string | null
          created_at?: string
          detail?: string | null
          expires_at?: string
          goal?: string
          id?: string
          needed_by?: string | null
          removed_reason?: string | null
          slots?: NonNullable<Json>
          status?: string
          student_id?: string
          timezone?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "class_requests_category_id_fkey"
            columns: ["category_id"]
            isOneToOne: false
            referencedRelation: "categories"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "class_requests_student_id_fkey"
            columns: ["student_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      contact_message_attachments: {
        Row: {
          created_at: string
          file_name: string
          id: string
          message_id: string
          mime_type: string
          path: string
          size_bytes: number
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          file_name: string
          id?: string
          message_id: string
          mime_type: string
          path: string
          size_bytes: number
        }
        Update: {
          created_at?: string
          file_name?: string
          id?: string
          message_id?: string
          mime_type?: string
          path?: string
          size_bytes?: number
        }
        Relationships: [
          {
            foreignKeyName: "contact_message_attachments_message_id_fkey"
            columns: ["message_id"]
            isOneToOne: false
            referencedRelation: "contact_messages"
            referencedColumns: ["id"]
          },
        ]
      }
      contact_messages: {
        Row: {
          created_at: string
          delivered_at: string | null
          delivery: Database["public"]["Enums"]["contact_delivery_status"]
          delivery_error: string | null
          email: string
          handled_at: string | null
          id: string
          ip: unknown
          kind: Database["public"]["Enums"]["contact_request_kind"]
          message: string
          name: string
          sender_id: string | null
          updated_at: string
          user_agent: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          delivered_at?: string | null
          delivery?: Database["public"]["Enums"]["contact_delivery_status"]
          delivery_error?: string | null
          email: string
          handled_at?: string | null
          id?: string
          ip?: unknown
          kind?: Database["public"]["Enums"]["contact_request_kind"]
          message: string
          name: string
          sender_id?: string | null
          updated_at?: string
          user_agent?: string | null
        }
        Update: {
          created_at?: string
          delivered_at?: string | null
          delivery?: Database["public"]["Enums"]["contact_delivery_status"]
          delivery_error?: string | null
          email?: string
          handled_at?: string | null
          id?: string
          ip?: unknown
          kind?: Database["public"]["Enums"]["contact_request_kind"]
          message?: string
          name?: string
          sender_id?: string | null
          updated_at?: string
          user_agent?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "contact_messages_sender_id_fkey"
            columns: ["sender_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      conversation_reads: {
        Row: {
          conversation_id: string
          last_read_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          conversation_id: string
          last_read_at?: string
          user_id: string
        }
        Update: {
          conversation_id?: string
          last_read_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "conversation_reads_conversation_id_fkey"
            columns: ["conversation_id"]
            isOneToOne: false
            referencedRelation: "conversations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "conversation_reads_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      conversation_reports: {
        Row: {
          conversation_id: string
          created_at: string
          handled_at: string | null
          handled_by: string | null
          id: string
          reason: string
          reporter_id: string
        }
        ComputedFields: never
        Insert: {
          conversation_id: string
          created_at?: string
          handled_at?: string | null
          handled_by?: string | null
          id?: string
          reason: string
          reporter_id: string
        }
        Update: {
          conversation_id?: string
          created_at?: string
          handled_at?: string | null
          handled_by?: string | null
          id?: string
          reason?: string
          reporter_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "conversation_reports_conversation_id_fkey"
            columns: ["conversation_id"]
            isOneToOne: false
            referencedRelation: "conversations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "conversation_reports_handled_by_fkey"
            columns: ["handled_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "conversation_reports_reporter_id_fkey"
            columns: ["reporter_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      conversations: {
        Row: {
          blocked_at: string | null
          blocked_reason: string | null
          created_at: string
          group_product_id: string | null
          id: string
          kind: string
          last_message_at: string | null
          student_id: string | null
          tutor_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          blocked_at?: string | null
          blocked_reason?: string | null
          created_at?: string
          group_product_id?: string | null
          id?: string
          kind?: string
          last_message_at?: string | null
          student_id?: string | null
          tutor_id: string
          updated_at?: string
        }
        Update: {
          blocked_at?: string | null
          blocked_reason?: string | null
          created_at?: string
          group_product_id?: string | null
          id?: string
          kind?: string
          last_message_at?: string | null
          student_id?: string | null
          tutor_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "conversations_group_product_id_fkey"
            columns: ["group_product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "conversations_student_id_fkey"
            columns: ["student_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "conversations_tutor_id_fkey"
            columns: ["tutor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      credits: {
        Row: {
          amount: number
          beneficiary_email: string | null
          beneficiary_id: string | null
          checkout_amount: number | null
          checkout_opened_at: string | null
          consumed_amount: number
          consumed_at: string | null
          created_at: string
          currency: string
          destino: string
          expires_at: string | null
          gift_message: string | null
          id: string
          issued_at: string | null
          kind: string
          payer_country: string | null
          product_id: string | null
          provider: string | null
          provider_metadata: Json | null
          provider_payment_id: string | null
          purchased_by: string | null
          referral_campaign_id: number | null
          referred_profile_id: string | null
          service_fee_amount: number
          source: string
          status: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          amount: number
          beneficiary_email?: string | null
          beneficiary_id?: string | null
          checkout_amount?: number | null
          checkout_opened_at?: string | null
          consumed_amount?: number
          consumed_at?: string | null
          created_at?: string
          currency: string
          destino: string
          expires_at?: string | null
          gift_message?: string | null
          id?: string
          issued_at?: string | null
          kind: string
          payer_country?: string | null
          product_id?: string | null
          provider?: string | null
          provider_metadata?: Json | null
          provider_payment_id?: string | null
          purchased_by?: string | null
          referral_campaign_id?: number | null
          referred_profile_id?: string | null
          service_fee_amount?: number
          source: string
          status?: string
          updated_at?: string
        }
        Update: {
          amount?: number
          beneficiary_email?: string | null
          beneficiary_id?: string | null
          checkout_amount?: number | null
          checkout_opened_at?: string | null
          consumed_amount?: number
          consumed_at?: string | null
          created_at?: string
          currency?: string
          destino?: string
          expires_at?: string | null
          gift_message?: string | null
          id?: string
          issued_at?: string | null
          kind?: string
          payer_country?: string | null
          product_id?: string | null
          provider?: string | null
          provider_metadata?: Json | null
          provider_payment_id?: string | null
          purchased_by?: string | null
          referral_campaign_id?: number | null
          referred_profile_id?: string | null
          service_fee_amount?: number
          source?: string
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "credits_beneficiary_id_fkey"
            columns: ["beneficiary_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "credits_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "credits_purchased_by_fkey"
            columns: ["purchased_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "credits_referral_campaign_id_fkey"
            columns: ["referral_campaign_id"]
            isOneToOne: false
            referencedRelation: "referral_campaigns"
            referencedColumns: ["rf_campaign_id"]
          },
          {
            foreignKeyName: "credits_referred_profile_id_fkey"
            columns: ["referred_profile_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      google_calendar_connections: {
        Row: {
          created_at: string
          google_email: string | null
          refresh_token: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          google_email?: string | null
          refresh_token: string
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          google_email?: string | null
          refresh_token?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "google_calendar_connections_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: true
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      group_class_expulsiones: {
        Row: {
          created_at: string
          expulsado_por: string | null
          group_class_id: string
          id: string
          motivo: string | null
          student_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          expulsado_por?: string | null
          group_class_id: string
          id?: string
          motivo?: string | null
          student_id: string
        }
        Update: {
          created_at?: string
          expulsado_por?: string | null
          group_class_id?: string
          id?: string
          motivo?: string | null
          student_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "group_class_expulsiones_expulsado_por_fkey"
            columns: ["expulsado_por"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "group_class_expulsiones_group_class_id_fkey"
            columns: ["group_class_id"]
            isOneToOne: false
            referencedRelation: "group_classes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "group_class_expulsiones_group_class_id_fkey"
            columns: ["group_class_id"]
            isOneToOne: false
            referencedRelation: "group_classes_public"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "group_class_expulsiones_student_id_fkey"
            columns: ["student_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      group_classes: {
        Row: {
          cancel_reason: string | null
          cancelled_at: string | null
          created_at: string
          daily_room_name: string | null
          end_at: string
          id: string
          product_id: string
          recordings_purged_at: string | null
          rescheduled_at: string | null
          sequence_no: number
          start_at: string
          status: string
          tutor_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          cancel_reason?: string | null
          cancelled_at?: string | null
          created_at?: string
          daily_room_name?: string | null
          end_at: string
          id?: string
          product_id: string
          recordings_purged_at?: string | null
          rescheduled_at?: string | null
          sequence_no?: number
          start_at: string
          status?: string
          tutor_id: string
          updated_at?: string
        }
        Update: {
          cancel_reason?: string | null
          cancelled_at?: string | null
          created_at?: string
          daily_room_name?: string | null
          end_at?: string
          id?: string
          product_id?: string
          recordings_purged_at?: string | null
          rescheduled_at?: string | null
          sequence_no?: number
          start_at?: string
          status?: string
          tutor_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "group_classes_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "group_classes_tutor_id_fkey"
            columns: ["tutor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      late_payment_refunds: {
        Row: {
          amount: number
          booking_id: string | null
          booking_status: Database["public"]["Enums"]["booking_status"] | null
          created_at: string
          currency: string
          event_id: string | null
          id: string
          order_id: string | null
          order_status: Database["public"]["Enums"]["order_status"] | null
          provider: string
          provider_payment_id: string
          provider_refund_id: string | null
          reason: string
        }
        ComputedFields: never
        Insert: {
          amount: number
          booking_id?: string | null
          booking_status?: Database["public"]["Enums"]["booking_status"] | null
          created_at?: string
          currency: string
          event_id?: string | null
          id?: string
          order_id?: string | null
          order_status?: Database["public"]["Enums"]["order_status"] | null
          provider?: string
          provider_payment_id: string
          provider_refund_id?: string | null
          reason: string
        }
        Update: {
          amount?: number
          booking_id?: string | null
          booking_status?: Database["public"]["Enums"]["booking_status"] | null
          created_at?: string
          currency?: string
          event_id?: string | null
          id?: string
          order_id?: string | null
          order_status?: Database["public"]["Enums"]["order_status"] | null
          provider?: string
          provider_payment_id?: string
          provider_refund_id?: string | null
          reason?: string
        }
        Relationships: [
          {
            foreignKeyName: "late_payment_refunds_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: false
            referencedRelation: "bookings"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "late_payment_refunds_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
        ]
      }
      messages: {
        Row: {
          attachment_name: string | null
          attachment_path: string | null
          attachment_size: number | null
          body: string
          booking_id: string | null
          conversation_id: string
          created_at: string
          expires_at: string | null
          id: string
          proposal_id: string | null
          sender_id: string
        }
        ComputedFields: never
        Insert: {
          attachment_name?: string | null
          attachment_path?: string | null
          attachment_size?: number | null
          body: string
          booking_id?: string | null
          conversation_id: string
          created_at?: string
          expires_at?: string | null
          id?: string
          proposal_id?: string | null
          sender_id: string
        }
        Update: {
          attachment_name?: string | null
          attachment_path?: string | null
          attachment_size?: number | null
          body?: string
          booking_id?: string | null
          conversation_id?: string
          created_at?: string
          expires_at?: string | null
          id?: string
          proposal_id?: string | null
          sender_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "messages_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: false
            referencedRelation: "bookings"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "messages_conversation_id_fkey"
            columns: ["conversation_id"]
            isOneToOne: false
            referencedRelation: "conversations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "messages_proposal_id_fkey"
            columns: ["proposal_id"]
            isOneToOne: false
            referencedRelation: "class_proposals"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "messages_sender_id_fkey"
            columns: ["sender_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      notifications: {
        Row: {
          channel: string
          created_at: string
          id: string
          idempotency_key: string
          payload: NonNullable<Json>
          read_at: string | null
          recipient_id: string
          sent_at: string | null
          status: Database["public"]["Enums"]["notification_status"]
          template: string
          type: string
        }
        ComputedFields: never
        Insert: {
          channel?: string
          created_at?: string
          id?: string
          idempotency_key: string
          payload?: NonNullable<Json>
          read_at?: string | null
          recipient_id: string
          sent_at?: string | null
          status?: Database["public"]["Enums"]["notification_status"]
          template: string
          type: string
        }
        Update: {
          channel?: string
          created_at?: string
          id?: string
          idempotency_key?: string
          payload?: NonNullable<Json>
          read_at?: string | null
          recipient_id?: string
          sent_at?: string | null
          status?: Database["public"]["Enums"]["notification_status"]
          template?: string
          type?: string
        }
        Relationships: [
          {
            foreignKeyName: "notifications_recipient_id_fkey"
            columns: ["recipient_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      orders: {
        Row: {
          checkout_amount: number | null
          checkout_opened_at: string | null
          created_at: string
          currency: string
          id: string
          lines_fingerprint: string
          provider: string
          provider_payment_id: string | null
          status: Database["public"]["Enums"]["order_status"]
          student_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          checkout_amount?: number | null
          checkout_opened_at?: string | null
          created_at?: string
          currency: string
          id?: string
          lines_fingerprint: string
          provider: string
          provider_payment_id?: string | null
          status?: Database["public"]["Enums"]["order_status"]
          student_id: string
          updated_at?: string
        }
        Update: {
          checkout_amount?: number | null
          checkout_opened_at?: string | null
          created_at?: string
          currency?: string
          id?: string
          lines_fingerprint?: string
          provider?: string
          provider_payment_id?: string | null
          status?: Database["public"]["Enums"]["order_status"]
          student_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "orders_student_id_fkey"
            columns: ["student_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      payment_methods: {
        Row: {
          brand: string | null
          created_at: string
          id: string
          last4: string | null
          profile_id: string
          provider: string
          provider_token: string
        }
        ComputedFields: never
        Insert: {
          brand?: string | null
          created_at?: string
          id?: string
          last4?: string | null
          profile_id: string
          provider: string
          provider_token: string
        }
        Update: {
          brand?: string | null
          created_at?: string
          id?: string
          last4?: string | null
          profile_id?: string
          provider?: string
          provider_token?: string
        }
        Relationships: [
          {
            foreignKeyName: "payment_methods_profile_id_fkey"
            columns: ["profile_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      payment_routing_rules: {
        Row: {
          charge_providers: string[]
          created_at: string
          es_por_defecto: boolean
          id: string
          is_active: boolean
          notes: string | null
          payee_country: string | null
          payer_country: string | null
          payout_providers: string[]
          priority: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          charge_providers: string[]
          created_at?: string
          es_por_defecto?: boolean
          id?: string
          is_active?: boolean
          notes?: string | null
          payee_country?: string | null
          payer_country?: string | null
          payout_providers: string[]
          priority?: number
          updated_at?: string
        }
        Update: {
          charge_providers?: string[]
          created_at?: string
          es_por_defecto?: boolean
          id?: string
          is_active?: boolean
          notes?: string | null
          payee_country?: string | null
          payer_country?: string | null
          payout_providers?: string[]
          priority?: number
          updated_at?: string
        }
        Relationships: []
      }
      payment_webhook_events: {
        Row: {
          booking_id: string
          event_id: string
          processed_at: string
        }
        ComputedFields: never
        Insert: {
          booking_id: string
          event_id: string
          processed_at?: string
        }
        Update: {
          booking_id?: string
          event_id?: string
          processed_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "payment_webhook_events_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: false
            referencedRelation: "bookings"
            referencedColumns: ["id"]
          },
        ]
      }
      payments: {
        Row: {
          booking_id: string
          checkout_amount: number | null
          checkout_opened_at: string | null
          created_at: string
          credit_amount: number
          credit_id: string | null
          currency: string
          failed_at: string | null
          funding_provider: string | null
          fx_rate: number | null
          gross_amount: number
          id: string
          paid_at: string | null
          payee_country: string | null
          payer_country: string | null
          platform_fee_amount: number
          platform_funded_amount: number
          provider: string | null
          provider_metadata: Json | null
          provider_payment_id: string | null
          refunded_amount: number
          service_fee_amount: number
          service_fee_pct: number
          settlement_currency: string | null
          status: Database["public"]["Enums"]["payment_status"]
          tier_split_pct: number
          tutor_net_amount: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          booking_id: string
          checkout_amount?: number | null
          checkout_opened_at?: string | null
          created_at?: string
          credit_amount?: number
          credit_id?: string | null
          currency: string
          failed_at?: string | null
          funding_provider?: string | null
          fx_rate?: number | null
          gross_amount: number
          id?: string
          paid_at?: string | null
          payee_country?: string | null
          payer_country?: string | null
          platform_fee_amount: number
          platform_funded_amount?: number
          provider?: string | null
          provider_metadata?: Json | null
          provider_payment_id?: string | null
          refunded_amount?: number
          service_fee_amount?: number
          service_fee_pct?: number
          settlement_currency?: string | null
          status?: Database["public"]["Enums"]["payment_status"]
          tier_split_pct: number
          tutor_net_amount: number
          updated_at?: string
        }
        Update: {
          booking_id?: string
          checkout_amount?: number | null
          checkout_opened_at?: string | null
          created_at?: string
          credit_amount?: number
          credit_id?: string | null
          currency?: string
          failed_at?: string | null
          funding_provider?: string | null
          fx_rate?: number | null
          gross_amount?: number
          id?: string
          paid_at?: string | null
          payee_country?: string | null
          payer_country?: string | null
          platform_fee_amount?: number
          platform_funded_amount?: number
          provider?: string | null
          provider_metadata?: Json | null
          provider_payment_id?: string | null
          refunded_amount?: number
          service_fee_amount?: number
          service_fee_pct?: number
          settlement_currency?: string | null
          status?: Database["public"]["Enums"]["payment_status"]
          tier_split_pct?: number
          tutor_net_amount?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "payments_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: true
            referencedRelation: "bookings"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payments_credit_id_fkey"
            columns: ["credit_id"]
            isOneToOne: false
            referencedRelation: "credits"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payments_credit_id_fkey"
            columns: ["credit_id"]
            isOneToOne: false
            referencedRelation: "mis_creditos"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payments_credit_id_fkey"
            columns: ["credit_id"]
            isOneToOne: false
            referencedRelation: "mis_regalos_comprados"
            referencedColumns: ["id"]
          },
        ]
      }
      payout_adjustments: {
        Row: {
          amount: number
          created_at: string
          credit_id: string
          id: string
          payout_id: string
          reason: string
        }
        ComputedFields: never
        Insert: {
          amount: number
          created_at?: string
          credit_id: string
          id?: string
          payout_id: string
          reason?: string
        }
        Update: {
          amount?: number
          created_at?: string
          credit_id?: string
          id?: string
          payout_id?: string
          reason?: string
        }
        Relationships: [
          {
            foreignKeyName: "payout_adjustments_credit_id_fkey"
            columns: ["credit_id"]
            isOneToOne: true
            referencedRelation: "credits"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payout_adjustments_credit_id_fkey"
            columns: ["credit_id"]
            isOneToOne: true
            referencedRelation: "mis_creditos"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payout_adjustments_credit_id_fkey"
            columns: ["credit_id"]
            isOneToOne: true
            referencedRelation: "mis_regalos_comprados"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payout_adjustments_payout_id_fkey"
            columns: ["payout_id"]
            isOneToOne: false
            referencedRelation: "payouts"
            referencedColumns: ["id"]
          },
        ]
      }
      payout_banks: {
        Row: {
          bank_code: string
          country: string
          created_at: string
          is_active: boolean
          name: string
          rejects_cpf: boolean
          updated_at: string
          wise_bank_code: string | null
        }
        ComputedFields: never
        Insert: {
          bank_code: string
          country: string
          created_at?: string
          is_active?: boolean
          name: string
          rejects_cpf?: boolean
          updated_at?: string
          wise_bank_code?: string | null
        }
        Update: {
          bank_code?: string
          country?: string
          created_at?: string
          is_active?: boolean
          name?: string
          rejects_cpf?: boolean
          updated_at?: string
          wise_bank_code?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "payout_banks_country_fkey"
            columns: ["country"]
            isOneToOne: false
            referencedRelation: "payout_country_rules"
            referencedColumns: ["country"]
          },
        ]
      }
      payout_country_rules: {
        Row: {
          account_help: string
          account_label: string
          account_patterns: NonNullable<Json>
          account_types: string[]
          branch_help: string | null
          branch_label: string | null
          branch_pattern: string | null
          country: string
          created_at: string
          currency: string
          document_patterns: NonNullable<Json>
          notas: string
          requires_branch: boolean
          updated_at: string
          wise_account_type: string | null
        }
        ComputedFields: never
        Insert: {
          account_help: string
          account_label: string
          account_patterns?: NonNullable<Json>
          account_types?: string[]
          branch_help?: string | null
          branch_label?: string | null
          branch_pattern?: string | null
          country: string
          created_at?: string
          currency: string
          document_patterns: NonNullable<Json>
          notas: string
          requires_branch?: boolean
          updated_at?: string
          wise_account_type?: string | null
        }
        Update: {
          account_help?: string
          account_label?: string
          account_patterns?: NonNullable<Json>
          account_types?: string[]
          branch_help?: string | null
          branch_label?: string | null
          branch_pattern?: string | null
          country?: string
          created_at?: string
          currency?: string
          document_patterns?: NonNullable<Json>
          notas?: string
          requires_branch?: boolean
          updated_at?: string
          wise_account_type?: string | null
        }
        Relationships: []
      }
      payout_items: {
        Row: {
          amount: number
          created_at: string
          id: string
          payment_id: string
          payout_id: string
        }
        ComputedFields: never
        Insert: {
          amount: number
          created_at?: string
          id?: string
          payment_id: string
          payout_id: string
        }
        Update: {
          amount?: number
          created_at?: string
          id?: string
          payment_id?: string
          payout_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "payout_items_payment_id_fkey"
            columns: ["payment_id"]
            isOneToOne: true
            referencedRelation: "payments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payout_items_payout_id_fkey"
            columns: ["payout_id"]
            isOneToOne: false
            referencedRelation: "payouts"
            referencedColumns: ["id"]
          },
        ]
      }
      payout_manual_channels: {
        Row: {
          channel: string
          created_at: string
          handle_label: string
          handle_pattern: string
          help: string
          is_active: boolean
          label: string
          sort_order: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          channel: string
          created_at?: string
          handle_label: string
          handle_pattern: string
          help: string
          is_active?: boolean
          label: string
          sort_order?: number
          updated_at?: string
        }
        Update: {
          channel?: string
          created_at?: string
          handle_label?: string
          handle_pattern?: string
          help?: string
          is_active?: boolean
          label?: string
          sort_order?: number
          updated_at?: string
        }
        Relationships: []
      }
      payouts: {
        Row: {
          academy_id: string | null
          adjustment_amount: number
          amount: number
          created_at: string
          currency: string
          failed_at: string | null
          failure_reason: string | null
          funding_provider: string | null
          id: string
          paid_at: string | null
          payee_country: string | null
          platform_funded_amount: number
          provider: string | null
          provider_metadata: Json | null
          provider_payout_id: string | null
          retention_until: string | null
          scheduled_for: string | null
          status: Database["public"]["Enums"]["payout_status"]
          tutor_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          academy_id?: string | null
          adjustment_amount?: number
          amount: number
          created_at?: string
          currency: string
          failed_at?: string | null
          failure_reason?: string | null
          funding_provider?: string | null
          id?: string
          paid_at?: string | null
          payee_country?: string | null
          platform_funded_amount?: number
          provider?: string | null
          provider_metadata?: Json | null
          provider_payout_id?: string | null
          retention_until?: string | null
          scheduled_for?: string | null
          status?: Database["public"]["Enums"]["payout_status"]
          tutor_id: string
          updated_at?: string
        }
        Update: {
          academy_id?: string | null
          adjustment_amount?: number
          amount?: number
          created_at?: string
          currency?: string
          failed_at?: string | null
          failure_reason?: string | null
          funding_provider?: string | null
          id?: string
          paid_at?: string | null
          payee_country?: string | null
          platform_funded_amount?: number
          provider?: string | null
          provider_metadata?: Json | null
          provider_payout_id?: string | null
          retention_until?: string | null
          scheduled_for?: string | null
          status?: Database["public"]["Enums"]["payout_status"]
          tutor_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "payouts_academy_id_fkey"
            columns: ["academy_id"]
            isOneToOne: false
            referencedRelation: "academies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payouts_academy_id_fkey"
            columns: ["academy_id"]
            isOneToOne: false
            referencedRelation: "academies_public"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payouts_tutor_id_fkey"
            columns: ["tutor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      product_availability_rules: {
        Row: {
          created_at: string
          product_id: string
          rule_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          product_id: string
          rule_id: string
        }
        Update: {
          created_at?: string
          product_id?: string
          rule_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "product_availability_rules_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "product_availability_rules_rule_id_fkey"
            columns: ["rule_id"]
            isOneToOne: false
            referencedRelation: "availability_rules"
            referencedColumns: ["id"]
          },
        ]
      }
      product_categories: {
        Row: {
          category_id: string
          product_id: string
        }
        ComputedFields: never
        Insert: {
          category_id: string
          product_id: string
        }
        Update: {
          category_id?: string
          product_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "product_categories_category_id_fkey"
            columns: ["category_id"]
            isOneToOne: false
            referencedRelation: "categories"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "product_categories_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
        ]
      }
      products: {
        Row: {
          academy_id: string | null
          assignment_mode: string
          auto_accept_bookings: boolean
          cancellation_policy: Json | null
          capacity: number | null
          created_at: string
          currency: string
          description: string | null
          faqs: NonNullable<Json>
          group_opened_by: string | null
          group_template_id: string | null
          id: string
          image_path: string | null
          inscripcion_cierra_at: string | null
          language: string | null
          level: Database["public"]["Enums"]["teaching_level"] | null
          min_seats: number | null
          minimo_evaluado_at: string | null
          mostrar_en_ficha: boolean
          outcome: string | null
          package_num_sessions: number | null
          price_amount: number
          pricing_model: Database["public"]["Enums"]["pricing_model"]
          requirements: NonNullable<Json>
          search_text: string | null
          search_vector: unknown
          session_duration_min: number | null
          slug: string | null
          start_time_increment_min: number | null
          status: Database["public"]["Enums"]["product_status"]
          title: string
          tutor_id: string
          updated_at: string
          visibility: string
        }
        ComputedFields: never
        Insert: {
          academy_id?: string | null
          assignment_mode?: string
          auto_accept_bookings?: boolean
          cancellation_policy?: Json | null
          capacity?: number | null
          created_at?: string
          currency: string
          description?: string | null
          faqs?: NonNullable<Json>
          group_opened_by?: string | null
          group_template_id?: string | null
          id?: string
          image_path?: string | null
          inscripcion_cierra_at?: string | null
          language?: string | null
          level?: Database["public"]["Enums"]["teaching_level"] | null
          min_seats?: number | null
          minimo_evaluado_at?: string | null
          mostrar_en_ficha?: boolean
          outcome?: string | null
          package_num_sessions?: number | null
          price_amount: number
          pricing_model: Database["public"]["Enums"]["pricing_model"]
          requirements?: NonNullable<Json>
          search_text?: never
          search_vector?: never
          session_duration_min?: number | null
          slug?: string | null
          start_time_increment_min?: number | null
          status?: Database["public"]["Enums"]["product_status"]
          title: string
          tutor_id: string
          updated_at?: string
          visibility?: string
        }
        Update: {
          academy_id?: string | null
          assignment_mode?: string
          auto_accept_bookings?: boolean
          cancellation_policy?: Json | null
          capacity?: number | null
          created_at?: string
          currency?: string
          description?: string | null
          faqs?: NonNullable<Json>
          group_opened_by?: string | null
          group_template_id?: string | null
          id?: string
          image_path?: string | null
          inscripcion_cierra_at?: string | null
          language?: string | null
          level?: Database["public"]["Enums"]["teaching_level"] | null
          min_seats?: number | null
          minimo_evaluado_at?: string | null
          mostrar_en_ficha?: boolean
          outcome?: string | null
          package_num_sessions?: number | null
          price_amount?: number
          pricing_model?: Database["public"]["Enums"]["pricing_model"]
          requirements?: NonNullable<Json>
          search_text?: never
          search_vector?: never
          session_duration_min?: number | null
          slug?: string | null
          start_time_increment_min?: number | null
          status?: Database["public"]["Enums"]["product_status"]
          title?: string
          tutor_id?: string
          updated_at?: string
          visibility?: string
        }
        Relationships: [
          {
            foreignKeyName: "products_academy_id_fkey"
            columns: ["academy_id"]
            isOneToOne: false
            referencedRelation: "academies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "products_academy_id_fkey"
            columns: ["academy_id"]
            isOneToOne: false
            referencedRelation: "academies_public"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "products_group_opened_by_fkey"
            columns: ["group_opened_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "products_group_template_id_fkey"
            columns: ["group_template_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "products_tutor_id_fkey"
            columns: ["tutor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      profiles: {
        Row: {
          avatar_path: string | null
          created_at: string
          full_name: string | null
          id: string
          onboarding_complete: boolean
          phone: string | null
          primary_goal: string | null
          referral_code: string | null
          referral_converted_at: string | null
          referral_rf_user_id: number | null
          stripe_customer_id: string | null
          timezone: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          avatar_path?: string | null
          created_at?: string
          full_name?: string | null
          id: string
          onboarding_complete?: boolean
          phone?: string | null
          primary_goal?: string | null
          referral_code?: string | null
          referral_converted_at?: string | null
          referral_rf_user_id?: number | null
          stripe_customer_id?: string | null
          timezone?: string
          updated_at?: string
        }
        Update: {
          avatar_path?: string | null
          created_at?: string
          full_name?: string | null
          id?: string
          onboarding_complete?: boolean
          phone?: string | null
          primary_goal?: string | null
          referral_code?: string | null
          referral_converted_at?: string | null
          referral_rf_user_id?: number | null
          stripe_customer_id?: string | null
          timezone?: string
          updated_at?: string
        }
        Relationships: []
      }
      referral_campaigns: {
        Row: {
          audience: string
          created_at: string
          reward_amount: number | null
          reward_currency: string | null
          reward_expires_days: number
          reward_kind: string
          reward_text: string
          reward_text_tutores: string | null
          rf_campaign_id: number
          rf_code: string
          rf_lang: string | null
          rf_name: string
          rf_status: string
          rf_url: string
          sort_order: number
          synced_at: string
          title: string
          updated_at: string
          visible: boolean
        }
        ComputedFields: never
        Insert: {
          audience: string
          created_at?: string
          reward_amount?: number | null
          reward_currency?: string | null
          reward_expires_days?: number
          reward_kind?: string
          reward_text: string
          reward_text_tutores?: string | null
          rf_campaign_id: number
          rf_code: string
          rf_lang?: string | null
          rf_name: string
          rf_status: string
          rf_url: string
          sort_order?: number
          synced_at?: string
          title: string
          updated_at?: string
          visible?: boolean
        }
        Update: {
          audience?: string
          created_at?: string
          reward_amount?: number | null
          reward_currency?: string | null
          reward_expires_days?: number
          reward_kind?: string
          reward_text?: string
          reward_text_tutores?: string | null
          rf_campaign_id?: number
          rf_code?: string
          rf_lang?: string | null
          rf_name?: string
          rf_status?: string
          rf_url?: string
          sort_order?: number
          synced_at?: string
          title?: string
          updated_at?: string
          visible?: boolean
        }
        Relationships: []
      }
      referral_memberships: {
        Row: {
          code: string
          created_at: string
          profile_id: string
          qr_url: string | null
          rf_campaign_id: number
          rf_user_id: number
          sharing: NonNullable<Json>
          url: string
        }
        ComputedFields: never
        Insert: {
          code: string
          created_at?: string
          profile_id: string
          qr_url?: string | null
          rf_campaign_id: number
          rf_user_id: number
          sharing?: NonNullable<Json>
          url: string
        }
        Update: {
          code?: string
          created_at?: string
          profile_id?: string
          qr_url?: string | null
          rf_campaign_id?: number
          rf_user_id?: number
          sharing?: NonNullable<Json>
          url?: string
        }
        Relationships: [
          {
            foreignKeyName: "referral_memberships_profile_id_fkey"
            columns: ["profile_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "referral_memberships_rf_campaign_id_fkey"
            columns: ["rf_campaign_id"]
            isOneToOne: false
            referencedRelation: "referral_campaigns"
            referencedColumns: ["rf_campaign_id"]
          },
        ]
      }
      referral_reports: {
        Row: {
          benefit_note: string | null
          created_at: string
          id: string
          note: string | null
          referred_email: string
          referred_name: string
          referrer_id: string
          referrer_role: string
          resolved_at: string | null
          resolved_by: string | null
          status: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          benefit_note?: string | null
          created_at?: string
          id?: string
          note?: string | null
          referred_email: string
          referred_name: string
          referrer_id: string
          referrer_role: string
          resolved_at?: string | null
          resolved_by?: string | null
          status?: string
          updated_at?: string
        }
        Update: {
          benefit_note?: string | null
          created_at?: string
          id?: string
          note?: string | null
          referred_email?: string
          referred_name?: string
          referrer_id?: string
          referrer_role?: string
          resolved_at?: string | null
          resolved_by?: string | null
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "referral_reports_referrer_id_fkey"
            columns: ["referrer_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "referral_reports_resolved_by_fkey"
            columns: ["resolved_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      refund_requests: {
        Row: {
          amount: number
          booking_id: string
          created_at: string
          currency: string
          id: string
          idempotency_key: string
          last_attempt_at: string | null
          last_error: string | null
          payment_id: string
          processed_at: string | null
          provider: string
          provider_payment_id: string | null
          provider_refund_id: string | null
          reason: string
          status: Database["public"]["Enums"]["refund_request_status"]
        }
        ComputedFields: never
        Insert: {
          amount: number
          booking_id: string
          created_at?: string
          currency: string
          id?: string
          idempotency_key: string
          last_attempt_at?: string | null
          last_error?: string | null
          payment_id: string
          processed_at?: string | null
          provider: string
          provider_payment_id?: string | null
          provider_refund_id?: string | null
          reason: string
          status?: Database["public"]["Enums"]["refund_request_status"]
        }
        Update: {
          amount?: number
          booking_id?: string
          created_at?: string
          currency?: string
          id?: string
          idempotency_key?: string
          last_attempt_at?: string | null
          last_error?: string | null
          payment_id?: string
          processed_at?: string | null
          provider?: string
          provider_payment_id?: string | null
          provider_refund_id?: string | null
          reason?: string
          status?: Database["public"]["Enums"]["refund_request_status"]
        }
        Relationships: [
          {
            foreignKeyName: "refund_requests_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: false
            referencedRelation: "bookings"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "refund_requests_payment_id_fkey"
            columns: ["payment_id"]
            isOneToOne: false
            referencedRelation: "payments"
            referencedColumns: ["id"]
          },
        ]
      }
      reviews: {
        Row: {
          author_display: string | null
          booking_id: string
          comment: string | null
          created_at: string
          id: string
          product_id: string
          rating: number
          student_id: string
          tutor_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          author_display?: string | null
          booking_id: string
          comment?: string | null
          created_at?: string
          id?: string
          product_id: string
          rating: number
          student_id: string
          tutor_id: string
          updated_at?: string
        }
        Update: {
          author_display?: string | null
          booking_id?: string
          comment?: string | null
          created_at?: string
          id?: string
          product_id?: string
          rating?: number
          student_id?: string
          tutor_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "reviews_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: true
            referencedRelation: "bookings"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "reviews_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "reviews_student_id_fkey"
            columns: ["student_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "reviews_tutor_id_fkey"
            columns: ["tutor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      session_recording_consents: {
        Row: {
          created_at: string
          session_id: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          session_id: string
          user_id: string
        }
        Update: {
          created_at?: string
          session_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "session_recording_consents_session_id_fkey"
            columns: ["session_id"]
            isOneToOne: false
            referencedRelation: "sessions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "session_recording_consents_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      session_reschedules: {
        Row: {
          created_at: string
          id: string
          new_start_at: string
          old_start_at: string
          proposed_by: string
          responded_at: string | null
          session_id: string
          status: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          new_start_at: string
          old_start_at: string
          proposed_by: string
          responded_at?: string | null
          session_id: string
          status?: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          id?: string
          new_start_at?: string
          old_start_at?: string
          proposed_by?: string
          responded_at?: string | null
          session_id?: string
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "session_reschedules_session_id_fkey"
            columns: ["session_id"]
            isOneToOne: false
            referencedRelation: "sessions"
            referencedColumns: ["id"]
          },
        ]
      }
      sessions: {
        Row: {
          access_closes_at: string | null
          access_opens_at: string | null
          booking_id: string
          cancelled_at: string | null
          completed_at: string | null
          created_at: string
          daily_room_name: string | null
          daily_room_url: string | null
          end_at: string
          extended_at: string | null
          group_class_id: string | null
          id: string
          recordings_purged_at: string | null
          renunciada_at: string | null
          sequence_no: number | null
          session_ref: string | null
          start_at: string
          status: Database["public"]["Enums"]["session_status"]
          student_id: string
          tutor_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          access_closes_at?: string | null
          access_opens_at?: string | null
          booking_id: string
          cancelled_at?: string | null
          completed_at?: string | null
          created_at?: string
          daily_room_name?: string | null
          daily_room_url?: string | null
          end_at: string
          extended_at?: string | null
          group_class_id?: string | null
          id?: string
          recordings_purged_at?: string | null
          renunciada_at?: string | null
          sequence_no?: number | null
          session_ref?: string | null
          start_at: string
          status?: Database["public"]["Enums"]["session_status"]
          student_id: string
          tutor_id: string
          updated_at?: string
        }
        Update: {
          access_closes_at?: string | null
          access_opens_at?: string | null
          booking_id?: string
          cancelled_at?: string | null
          completed_at?: string | null
          created_at?: string
          daily_room_name?: string | null
          daily_room_url?: string | null
          end_at?: string
          extended_at?: string | null
          group_class_id?: string | null
          id?: string
          recordings_purged_at?: string | null
          renunciada_at?: string | null
          sequence_no?: number | null
          session_ref?: string | null
          start_at?: string
          status?: Database["public"]["Enums"]["session_status"]
          student_id?: string
          tutor_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "sessions_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: false
            referencedRelation: "bookings"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sessions_group_class_id_fkey"
            columns: ["group_class_id"]
            isOneToOne: false
            referencedRelation: "group_classes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sessions_group_class_id_fkey"
            columns: ["group_class_id"]
            isOneToOne: false
            referencedRelation: "group_classes_public"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sessions_student_id_fkey"
            columns: ["student_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sessions_tutor_id_fkey"
            columns: ["tutor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      signup_attempts: {
        Row: {
          created_at: string
          id: string
          ip: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          ip: string
        }
        Update: {
          created_at?: string
          id?: string
          ip?: string
        }
        Relationships: []
      }
      social_resources: {
        Row: {
          academy_id: string | null
          audience: Database["public"]["Enums"]["social_resource_audience"]
          category: string | null
          created_at: string
          created_by: string | null
          deleted_at: string | null
          description: string | null
          external_url: string | null
          file_name: string | null
          file_path: string | null
          id: string
          is_published: boolean
          kind: string
          mime_type: string | null
          size_bytes: number | null
          sort_order: number
          tier_ids: string[]
          title: string
          tutor_ids: string[]
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          academy_id?: string | null
          audience?: Database["public"]["Enums"]["social_resource_audience"]
          category?: string | null
          created_at?: string
          created_by?: string | null
          deleted_at?: string | null
          description?: string | null
          external_url?: string | null
          file_name?: string | null
          file_path?: string | null
          id?: string
          is_published?: boolean
          kind: string
          mime_type?: string | null
          size_bytes?: number | null
          sort_order?: number
          tier_ids?: string[]
          title: string
          tutor_ids?: string[]
          updated_at?: string
        }
        Update: {
          academy_id?: string | null
          audience?: Database["public"]["Enums"]["social_resource_audience"]
          category?: string | null
          created_at?: string
          created_by?: string | null
          deleted_at?: string | null
          description?: string | null
          external_url?: string | null
          file_name?: string | null
          file_path?: string | null
          id?: string
          is_published?: boolean
          kind?: string
          mime_type?: string | null
          size_bytes?: number | null
          sort_order?: number
          tier_ids?: string[]
          title?: string
          tutor_ids?: string[]
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "social_resources_academy_id_fkey"
            columns: ["academy_id"]
            isOneToOne: false
            referencedRelation: "academies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "social_resources_academy_id_fkey"
            columns: ["academy_id"]
            isOneToOne: false
            referencedRelation: "academies_public"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "social_resources_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      storage_purge_queue: {
        Row: {
          attempts: number
          bucket_id: string
          enqueued_at: string
          id: string
          last_error: string | null
          path: string
        }
        ComputedFields: never
        Insert: {
          attempts?: number
          bucket_id: string
          enqueued_at?: string
          id?: string
          last_error?: string | null
          path: string
        }
        Update: {
          attempts?: number
          bucket_id?: string
          enqueued_at?: string
          id?: string
          last_error?: string | null
          path?: string
        }
        Relationships: []
      }
      student_interests: {
        Row: {
          category_id: string
          student_id: string
        }
        ComputedFields: never
        Insert: {
          category_id: string
          student_id: string
        }
        Update: {
          category_id?: string
          student_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "student_interests_category_id_fkey"
            columns: ["category_id"]
            isOneToOne: false
            referencedRelation: "categories"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "student_interests_student_id_fkey"
            columns: ["student_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      terms_acceptances: {
        Row: {
          accepted_at: string
          id: string
          locale: string
          user_id: string
          version: string
        }
        ComputedFields: never
        Insert: {
          accepted_at?: string
          id?: string
          locale: string
          user_id: string
          version: string
        }
        Update: {
          accepted_at?: string
          id?: string
          locale?: string
          user_id?: string
          version?: string
        }
        Relationships: [
          {
            foreignKeyName: "terms_acceptances_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      timezone_countries: {
        Row: {
          country: string
          timezone: string
        }
        ComputedFields: never
        Insert: {
          country: string
          timezone: string
        }
        Update: {
          country?: string
          timezone?: string
        }
        Relationships: []
      }
      tutor_categories: {
        Row: {
          category_id: string
          tutor_id: string
        }
        ComputedFields: never
        Insert: {
          category_id: string
          tutor_id: string
        }
        Update: {
          category_id?: string
          tutor_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "tutor_categories_category_id_fkey"
            columns: ["category_id"]
            isOneToOne: false
            referencedRelation: "categories"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tutor_categories_tutor_id_fkey"
            columns: ["tutor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      tutor_download_leads: {
        Row: {
          consent_at: string
          created_at: string
          download_id: string
          email: string
          id: string
          ip: unknown
          name: string
          tutor_id: string
          user_agent: string | null
        }
        ComputedFields: never
        Insert: {
          consent_at?: string
          created_at?: string
          download_id: string
          email: string
          id?: string
          ip?: unknown
          name: string
          tutor_id: string
          user_agent?: string | null
        }
        Update: {
          consent_at?: string
          created_at?: string
          download_id?: string
          email?: string
          id?: string
          ip?: unknown
          name?: string
          tutor_id?: string
          user_agent?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "tutor_download_leads_download_id_fkey"
            columns: ["download_id"]
            isOneToOne: false
            referencedRelation: "tutor_downloads"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tutor_download_leads_tutor_id_fkey"
            columns: ["tutor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      tutor_downloads: {
        Row: {
          created_at: string
          deleted_at: string | null
          description: string | null
          file_name: string
          file_path: string
          id: string
          size_bytes: number
          sort_order: number
          title: string
          tutor_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          deleted_at?: string | null
          description?: string | null
          file_name: string
          file_path: string
          id?: string
          size_bytes: number
          sort_order?: number
          title: string
          tutor_id: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          deleted_at?: string | null
          description?: string | null
          file_name?: string
          file_path?: string
          id?: string
          size_bytes?: number
          sort_order?: number
          title?: string
          tutor_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "tutor_downloads_tutor_id_fkey"
            columns: ["tutor_id"]
            isOneToOne: false
            referencedRelation: "tutor_profiles"
            referencedColumns: ["profile_id"]
          },
          {
            foreignKeyName: "tutor_downloads_tutor_id_fkey"
            columns: ["tutor_id"]
            isOneToOne: false
            referencedRelation: "tutors_public"
            referencedColumns: ["profile_id"]
          },
        ]
      }
      tutor_manual_payout_destinations: {
        Row: {
          channel: string
          created_at: string
          handle: string
          handle_masked: string | null
          holder_name: string
          tutor_id: string
          updated_at: string
          verified_account_id: string | null
        }
        ComputedFields: never
        Insert: {
          channel: string
          created_at?: string
          handle: string
          handle_masked?: never
          holder_name: string
          tutor_id: string
          updated_at?: string
          verified_account_id?: string | null
        }
        Update: {
          channel?: string
          created_at?: string
          handle?: string
          handle_masked?: never
          holder_name?: string
          tutor_id?: string
          updated_at?: string
          verified_account_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "tutor_manual_payout_destinations_channel_fkey"
            columns: ["channel"]
            isOneToOne: false
            referencedRelation: "payout_manual_channels"
            referencedColumns: ["channel"]
          },
          {
            foreignKeyName: "tutor_manual_payout_destinations_tutor_id_fkey"
            columns: ["tutor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      tutor_materials: {
        Row: {
          created_at: string
          file_name: string
          id: string
          product_id: string | null
          size_bytes: number
          storage_path: string
          tutor_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          file_name: string
          id?: string
          product_id?: string | null
          size_bytes: number
          storage_path: string
          tutor_id: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          file_name?: string
          id?: string
          product_id?: string | null
          size_bytes?: number
          storage_path?: string
          tutor_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "tutor_materials_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tutor_materials_tutor_id_fkey"
            columns: ["tutor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      tutor_payout_accounts: {
        Row: {
          bank_account: string
          bank_account_last4: string | null
          bank_account_type: string | null
          bank_branch: string | null
          bank_code: string
          beneficiary_address_line: string | null
          beneficiary_city: string | null
          beneficiary_dob: string | null
          beneficiary_document: string
          beneficiary_document_type: string
          beneficiary_first_name: string
          beneficiary_last_name: string
          beneficiary_phone: string | null
          beneficiary_postcode: string | null
          beneficiary_state: string | null
          country: string
          created_at: string
          stripe_tos_accepted_at: string | null
          stripe_tos_ip: unknown
          tutor_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          bank_account: string
          bank_account_last4?: never
          bank_account_type?: string | null
          bank_branch?: string | null
          bank_code: string
          beneficiary_address_line?: string | null
          beneficiary_city?: string | null
          beneficiary_dob?: string | null
          beneficiary_document: string
          beneficiary_document_type: string
          beneficiary_first_name: string
          beneficiary_last_name: string
          beneficiary_phone?: string | null
          beneficiary_postcode?: string | null
          beneficiary_state?: string | null
          country: string
          created_at?: string
          stripe_tos_accepted_at?: string | null
          stripe_tos_ip?: unknown
          tutor_id: string
          updated_at?: string
        }
        Update: {
          bank_account?: string
          bank_account_last4?: never
          bank_account_type?: string | null
          bank_branch?: string | null
          bank_code?: string
          beneficiary_address_line?: string | null
          beneficiary_city?: string | null
          beneficiary_dob?: string | null
          beneficiary_document?: string
          beneficiary_document_type?: string
          beneficiary_first_name?: string
          beneficiary_last_name?: string
          beneficiary_phone?: string | null
          beneficiary_postcode?: string | null
          beneficiary_state?: string | null
          country?: string
          created_at?: string
          stripe_tos_accepted_at?: string | null
          stripe_tos_ip?: unknown
          tutor_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "tutor_payout_accounts_country_bank_code_fkey"
            columns: ["country", "bank_code"]
            isOneToOne: false
            referencedRelation: "payout_banks"
            referencedColumns: ["country", "bank_code"]
          },
          {
            foreignKeyName: "tutor_payout_accounts_country_fkey"
            columns: ["country"]
            isOneToOne: false
            referencedRelation: "payout_country_rules"
            referencedColumns: ["country"]
          },
          {
            foreignKeyName: "tutor_payout_accounts_tutor_id_fkey"
            columns: ["tutor_id"]
            isOneToOne: true
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      tutor_payout_preferences: {
        Row: {
          created_at: string
          method: string
          tutor_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          method: string
          tutor_id: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          method?: string
          tutor_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "tutor_payout_preferences_tutor_id_fkey"
            columns: ["tutor_id"]
            isOneToOne: true
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      tutor_profiles: {
        Row: {
          academy_id: string | null
          approval_notes: string | null
          approval_status: Database["public"]["Enums"]["tutor_approval_status"]
          approved_at: string | null
          avatar_path: string | null
          badges: string[]
          bio: string | null
          created_at: string
          display_name: string | null
          faqs: NonNullable<Json>
          group_classes_auto_at: string | null
          group_classes_enabled: boolean
          headline: string | null
          identity_verification_status: Database["public"]["Enums"]["identity_verification_status"]
          payout_country: string | null
          profile_id: string
          rating_avg: number | null
          rating_count: number
          search_text: string | null
          slug: string | null
          socials: NonNullable<Json>
          stripe_connect_account_id: string | null
          teaching_level: Database["public"]["Enums"]["teaching_level"] | null
          tier_id: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          academy_id?: string | null
          approval_notes?: string | null
          approval_status?: Database["public"]["Enums"]["tutor_approval_status"]
          approved_at?: string | null
          avatar_path?: string | null
          badges?: string[]
          bio?: string | null
          created_at?: string
          display_name?: string | null
          faqs?: NonNullable<Json>
          group_classes_auto_at?: string | null
          group_classes_enabled?: boolean
          headline?: string | null
          identity_verification_status?: Database["public"]["Enums"]["identity_verification_status"]
          payout_country?: string | null
          profile_id: string
          rating_avg?: number | null
          rating_count?: number
          search_text?: never
          slug?: string | null
          socials?: NonNullable<Json>
          stripe_connect_account_id?: string | null
          teaching_level?: Database["public"]["Enums"]["teaching_level"] | null
          tier_id?: string | null
          updated_at?: string
        }
        Update: {
          academy_id?: string | null
          approval_notes?: string | null
          approval_status?: Database["public"]["Enums"]["tutor_approval_status"]
          approved_at?: string | null
          avatar_path?: string | null
          badges?: string[]
          bio?: string | null
          created_at?: string
          display_name?: string | null
          faqs?: NonNullable<Json>
          group_classes_auto_at?: string | null
          group_classes_enabled?: boolean
          headline?: string | null
          identity_verification_status?: Database["public"]["Enums"]["identity_verification_status"]
          payout_country?: string | null
          profile_id?: string
          rating_avg?: number | null
          rating_count?: number
          search_text?: never
          slug?: string | null
          socials?: NonNullable<Json>
          stripe_connect_account_id?: string | null
          teaching_level?: Database["public"]["Enums"]["teaching_level"] | null
          tier_id?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "tutor_profiles_academy_id_fkey"
            columns: ["academy_id"]
            isOneToOne: false
            referencedRelation: "academies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tutor_profiles_academy_id_fkey"
            columns: ["academy_id"]
            isOneToOne: false
            referencedRelation: "academies_public"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tutor_profiles_profile_id_fkey"
            columns: ["profile_id"]
            isOneToOne: true
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tutor_profiles_tier_id_fkey"
            columns: ["tier_id"]
            isOneToOne: false
            referencedRelation: "tutor_tiers"
            referencedColumns: ["id"]
          },
        ]
      }
      tutor_seguimientos: {
        Row: {
          encolado_at: string | null
          paso: number
          solicitado_at: string
          tutor_id: string
        }
        ComputedFields: never
        Insert: {
          encolado_at?: string | null
          paso: number
          solicitado_at?: string
          tutor_id: string
        }
        Update: {
          encolado_at?: string | null
          paso?: number
          solicitado_at?: string
          tutor_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "tutor_seguimientos_tutor_id_fkey"
            columns: ["tutor_id"]
            isOneToOne: false
            referencedRelation: "tutor_profiles"
            referencedColumns: ["profile_id"]
          },
          {
            foreignKeyName: "tutor_seguimientos_tutor_id_fkey"
            columns: ["tutor_id"]
            isOneToOne: false
            referencedRelation: "tutors_public"
            referencedColumns: ["profile_id"]
          },
        ]
      }
      tutor_tiers: {
        Row: {
          created_at: string
          description: string | null
          id: string
          is_default: boolean
          name: string
          split_pct: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          description?: string | null
          id?: string
          is_default?: boolean
          name: string
          split_pct: number
          updated_at?: string
        }
        Update: {
          created_at?: string
          description?: string | null
          id?: string
          is_default?: boolean
          name?: string
          split_pct?: number
          updated_at?: string
        }
        Relationships: []
      }
      tutor_views: {
        Row: {
          class_views: number
          first_viewed_at: string
          last_viewed_at: string
          tutor_id: string
          user_id: string
          views: number
        }
        ComputedFields: never
        Insert: {
          class_views?: number
          first_viewed_at?: string
          last_viewed_at?: string
          tutor_id: string
          user_id: string
          views?: number
        }
        Update: {
          class_views?: number
          first_viewed_at?: string
          last_viewed_at?: string
          tutor_id?: string
          user_id?: string
          views?: number
        }
        Relationships: [
          {
            foreignKeyName: "tutor_views_tutor_id_fkey"
            columns: ["tutor_id"]
            isOneToOne: false
            referencedRelation: "tutor_profiles"
            referencedColumns: ["profile_id"]
          },
          {
            foreignKeyName: "tutor_views_tutor_id_fkey"
            columns: ["tutor_id"]
            isOneToOne: false
            referencedRelation: "tutors_public"
            referencedColumns: ["profile_id"]
          },
          {
            foreignKeyName: "tutor_views_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      user_roles: {
        Row: {
          created_at: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        Update: {
          created_at?: string
          role?: Database["public"]["Enums"]["app_role"]
          user_id?: string
        }
        Relationships: []
      }
      verification_documents: {
        Row: {
          created_at: string
          doc_type: string
          id: string
          link_url: string | null
          review_notes: string | null
          reviewed_at: string | null
          reviewed_by: string | null
          status: Database["public"]["Enums"]["document_status"]
          storage_path: string | null
          tutor_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          doc_type: string
          id?: string
          link_url?: string | null
          review_notes?: string | null
          reviewed_at?: string | null
          reviewed_by?: string | null
          status?: Database["public"]["Enums"]["document_status"]
          storage_path?: string | null
          tutor_id: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          doc_type?: string
          id?: string
          link_url?: string | null
          review_notes?: string | null
          reviewed_at?: string | null
          reviewed_by?: string | null
          status?: Database["public"]["Enums"]["document_status"]
          storage_path?: string | null
          tutor_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "verification_documents_reviewed_by_fkey"
            columns: ["reviewed_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "verification_documents_tutor_id_fkey"
            columns: ["tutor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      academies_public: {
        Row: {
          brand_color: string | null
          created_at: string | null
          description: string | null
          id: string | null
          logo_path: string | null
          name: string | null
          price_currency: string | null
          price_from: number | null
          product_count: number | null
          rating_avg: number | null
          rating_count: number | null
          slug: string | null
          tagline: string | null
          tutor_count: number | null
          website: string | null
        }
        ComputedFields: never
        Relationships: []
      }
      fondeo_del_ciclo: {
        Row: {
          a_pagar: number | null
          currency: string | null
          funding_provider: string | null
          ordenes: number | null
          pone_la_plataforma: number | null
          respaldado_por_caja: number | null
        }
        ComputedFields: never
        Relationships: []
      }
      group_classes_public: {
        Row: {
          capacity: number | null
          cupos_apartados: number | null
          cupos_libres: number | null
          end_at: string | null
          group_template_id: string | null
          id: string | null
          inscripcion_cierra_at: string | null
          inscritos_pagados: number | null
          min_seats: number | null
          product_id: string | null
          sequence_no: number | null
          start_at: string | null
          title: string | null
          tutor_id: string | null
        }
        ComputedFields: never
        Relationships: [
          {
            foreignKeyName: "group_classes_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "group_classes_tutor_id_fkey"
            columns: ["tutor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "products_group_template_id_fkey"
            columns: ["group_template_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
        ]
      }
      mis_creditos: {
        Row: {
          amount: number | null
          consumed_amount: number | null
          consumed_at: string | null
          created_at: string | null
          currency: string | null
          destino: string | null
          expires_at: string | null
          gift_message: string | null
          id: string | null
          issued_at: string | null
          kind: string | null
          product_id: string | null
          referral_campaign_id: number | null
          restante: number | null
          source: string | null
          status: string | null
        }
        ComputedFields: never
        Insert: {
          amount?: number | null
          consumed_amount?: number | null
          consumed_at?: string | null
          created_at?: string | null
          currency?: string | null
          destino?: string | null
          expires_at?: string | null
          gift_message?: string | null
          id?: string | null
          issued_at?: string | null
          kind?: string | null
          product_id?: string | null
          referral_campaign_id?: number | null
          restante?: never
          source?: string | null
          status?: string | null
        }
        Update: {
          amount?: number | null
          consumed_amount?: number | null
          consumed_at?: string | null
          created_at?: string | null
          currency?: string | null
          destino?: string | null
          expires_at?: string | null
          gift_message?: string | null
          id?: string | null
          issued_at?: string | null
          kind?: string | null
          product_id?: string | null
          referral_campaign_id?: number | null
          restante?: never
          source?: string | null
          status?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "credits_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "credits_referral_campaign_id_fkey"
            columns: ["referral_campaign_id"]
            isOneToOne: false
            referencedRelation: "referral_campaigns"
            referencedColumns: ["rf_campaign_id"]
          },
        ]
      }
      mis_regalos_comprados: {
        Row: {
          amount: number | null
          beneficiary_email: string | null
          canjeado: boolean | null
          consumed_at: string | null
          created_at: string | null
          currency: string | null
          expires_at: string | null
          gift_message: string | null
          id: string | null
          issued_at: string | null
          product_id: string | null
          service_fee_amount: number | null
          status: string | null
        }
        ComputedFields: never
        Insert: {
          amount?: number | null
          beneficiary_email?: string | null
          canjeado?: never
          consumed_at?: string | null
          created_at?: string | null
          currency?: string | null
          expires_at?: string | null
          gift_message?: string | null
          id?: string | null
          issued_at?: string | null
          product_id?: string | null
          service_fee_amount?: number | null
          status?: string | null
        }
        Update: {
          amount?: number | null
          beneficiary_email?: string | null
          canjeado?: never
          consumed_at?: string | null
          created_at?: string | null
          currency?: string | null
          expires_at?: string | null
          gift_message?: string | null
          id?: string | null
          issued_at?: string | null
          product_id?: string | null
          service_fee_amount?: number | null
          status?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "credits_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
        ]
      }
      tutors_public: {
        Row: {
          approval_status:
            | Database["public"]["Enums"]["tutor_approval_status"]
            | null
          avatar_path: string | null
          badges: string[] | null
          bio: string | null
          display_name: string | null
          headline: string | null
          price_currency: string | null
          price_from: number | null
          profile_id: string | null
          rating_avg: number | null
          rating_count: number | null
        }
        ComputedFields: never
        Relationships: [
          {
            foreignKeyName: "tutor_profiles_profile_id_fkey"
            columns: ["profile_id"]
            isOneToOne: true
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Functions: {
      abrir_clase_grupal: {
        Args: { p_product: string; p_slots: string[] }
        Returns: string
      }
      academia_alumnos: {
        Args: { p_academy: string }
        Returns: {
          accepted_at: string
          avatar_path: string
          email: string
          full_name: string
          invited_at: string
          member_id: string
          profile_id: string
          reservas: number
          status: string
        }[]
      }
      academia_asignar_horario: {
        Args: { p_academy: string; p_datos: Json }
        Returns: Json
      }
      academia_asistencia: {
        Args: { p_academy: string; p_alumno?: string }
        Returns: {
          ausencias: number
          booking_id: string
          booking_status: string
          canceladas: number
          completadas: number
          currency: string
          full_name: string
          pendientes: number
          primera: string
          product_id: string
          sesiones: number
          student_id: string
          title: string
          total_amount: number
          tutor_id: string
          ultima: string
        }[]
      }
      academia_baja_alumno: {
        Args: { p_academy: string; p_member: string }
        Returns: undefined
      }
      academia_baja_tutor: {
        Args: { p_academy: string; p_tutor: string }
        Returns: number
      }
      academia_borrar_anuncio: {
        Args: { p_academy: string; p_id: string }
        Returns: undefined
      }
      academia_borrar_grupo: {
        Args: { p_academy: string; p_id: string }
        Returns: undefined
      }
      academia_borrar_recurso: {
        Args: { p_academy: string; p_id: string }
        Returns: undefined
      }
      academia_cancelar_reserva: {
        Args: { p_academy: string; p_booking: string; p_motivo?: string }
        Returns: Json
      }
      academia_conversaciones: {
        Args: { p_academy: string }
        Returns: {
          blocked_at: string
          created_at: string
          group_product_id: string
          group_title: string
          id: string
          kind: string
          last_message_at: string
          mensajes: number
          student_id: string
          student_name: string
          tutor_id: string
          tutor_name: string
          ultimo_mensaje: string
        }[]
      }
      academia_editar_alumnos: {
        Args: { p_academy: string; p_datos: Json; p_members: string[] }
        Returns: number
      }
      academia_editar_asignacion: {
        Args: { p_academy: string; p_booking: string; p_datos: Json }
        Returns: Json
      }
      academia_editar_tutor: {
        Args: { p_academy: string; p_datos: Json; p_tutor: string }
        Returns: undefined
      }
      academia_estadisticas: {
        Args: {
          p_academy: string
          p_desde?: string
          p_hasta?: string
          p_tutor?: string
        }
        Returns: Json
      }
      academia_estado_oferta: {
        Args: { p_academy: string; p_estado: string; p_product: string }
        Returns: undefined
      }
      academia_ficha: {
        Args: { p_academy: string }
        Returns: {
          allow_public_offers: boolean
          brand_color: string
          commission_pct: number
          cover_path: string
          created_at: string
          description: string
          id: string
          logo_path: string
          name: string
          owner_id: string
          payout_country: string
          pending_changes: Json
          pending_changes_rejection: string
          policies_url: string
          slug: string
          status: Database["public"]["Enums"]["academy_status"]
          tagline: string
          website: string
        }[]
      }
      academia_guardar_anuncio: {
        Args: { p_academy: string; p_datos: Json; p_id: string }
        Returns: string
      }
      academia_guardar_grupo: {
        Args: { p_academy: string; p_id: string; p_nombre: string }
        Returns: string
      }
      academia_guardar_horario: {
        Args: { p_academy: string; p_cambios: Json; p_tutor: string }
        Returns: Json
      }
      academia_guardar_oferta: {
        Args: { p_academy: string; p_datos: Json; p_product?: string }
        Returns: string
      }
      academia_guardar_paquete_tutor: {
        Args: { p_academy: string; p_datos: Json; p_email: string }
        Returns: undefined
      }
      academia_guardar_recurso: {
        Args: { p_academy: string; p_datos: Json }
        Returns: string
      }
      academia_horarios: {
        Args: { p_academy: string; p_tutor: string }
        Returns: Json
      }
      academia_imagen_publicada: { Args: { p_name: string }; Returns: boolean }
      academia_ingresos: {
        Args: { p_academy: string; p_desde?: string; p_hasta?: string }
        Returns: Json
      }
      academia_invitar_alumnos: {
        Args: { p_academy: string; p_emails: string[] }
        Returns: Json
      }
      academia_invitar_tutor: {
        Args: { p_academy: string; p_email: string }
        Returns: string
      }
      academia_mensajes: {
        Args: { p_academy: string; p_conversation: string }
        Returns: {
          attachment_name: string
          attachment_size: number
          body: string
          booking_id: string
          created_at: string
          del_tutor: boolean
          id: string
          proposal_id: string
          sender_id: string
          sender_name: string
        }[]
      }
      academia_mostrar_en_ficha: {
        Args: { p_academy: string; p_product: string; p_valor: boolean }
        Returns: undefined
      }
      academia_oferta: {
        Args: { p_academy: string; p_product: string }
        Returns: Json
      }
      academia_ofertas: {
        Args: { p_academy: string }
        Returns: {
          assignment_mode: string
          auto_accept_bookings: boolean
          created_at: string
          currency: string
          id: string
          image_path: string
          package_num_sessions: number
          price_amount: number
          pricing_model: Database["public"]["Enums"]["pricing_model"]
          reservas: number
          session_duration_min: number
          status: Database["public"]["Enums"]["product_status"]
          title: string
          tutor_id: string
          tutor_name: string
          updated_at: string
          visibility: string
        }[]
      }
      academia_ordenes_de_pago: { Args: { p_academy: string }; Returns: Json }
      academia_peticiones: {
        Args: { p_academy: string }
        Returns: {
          created_at: string
          date: string
          decided_at: string
          decided_by: string
          decision_reason: string
          end_time: string
          id: string
          reason: string
          start_time: string
          status: string
          tutor_id: string
          tutor_name: string
        }[]
      }
      academia_proponer_perfil: {
        Args: { p_academy: string; p_datos: Json }
        Returns: undefined
      }
      academia_puede_escribir_imagen: {
        Args: { p_carpeta: string }
        Returns: boolean
      }
      academia_puerta: { Args: { p_academy: string }; Returns: undefined }
      academia_que_lee: { Args: { p_conversation: string }; Returns: string }
      academia_reasignar_reserva: {
        Args: { p_academy: string; p_booking: string; p_tutor_nuevo: string }
        Returns: Json
      }
      academia_reportar_conversacion: {
        Args: { p_academy: string; p_conversation: string; p_reason: string }
        Returns: string
      }
      academia_reserva_sesiones: {
        Args: { p_academy: string; p_booking: string }
        Returns: {
          end_at: string
          id: string
          reagenda_id: string
          reagenda_new_start_at: string
          reagenda_proposed_by: string
          session_ref: string
          start_at: string
          status: Database["public"]["Enums"]["session_status"]
        }[]
      }
      academia_reservas: {
        Args: { p_academy: string; p_filtros?: Json }
        Returns: {
          booking_ref: string
          cancelled_at: string
          created_at: string
          currency: string
          id: string
          mandatory: boolean
          needs_reassignment: boolean
          num_sessions: number
          pricing_model: Database["public"]["Enums"]["pricing_model"]
          product_id: string
          product_title: string
          proxima_sesion: string
          reassigned_from: string
          status: Database["public"]["Enums"]["booking_status"]
          student_id: string
          student_name: string
          total_amount: number
          tutor_id: string
          tutor_name: string
          ultima_sesion: string
        }[]
      }
      academia_resolver_peticion: {
        Args: {
          p_academy: string
          p_aceptar: boolean
          p_motivo?: string
          p_request: string
        }
        Returns: string
      }
      academia_resumen: { Args: { p_academy: string }; Returns: Json }
      academia_tutor: {
        Args: { p_academy: string; p_tutor: string }
        Returns: {
          avatar_path: string
          bio: string
          categorias: string[]
          display_name: string
          headline: string
        }[]
      }
      academia_tutores: {
        Args: { p_academy: string }
        Returns: {
          accepted_at: string
          approval_status: Database["public"]["Enums"]["tutor_approval_status"]
          avatar_path: string
          email: string
          estado: string
          full_name: string
          identity_verification_status: Database["public"]["Enums"]["identity_verification_status"]
          invited_at: string
          member_id: string
          ofertas: number
          profile_id: string
        }[]
      }
      acceso_a_la_oferta: {
        Args: { p_ref: string }
        Returns: {
          academia_id: string
          academia_nombre: string
          academia_slug: string
          motivo: string
          oferta_id: string
          puede_reservar: boolean
          puede_ver: boolean
        }[]
      }
      account_deletion_blockers: { Args: { p_user_id: string }; Returns: Json }
      account_deletion_state: { Args: { p_user_id: string }; Returns: Json }
      account_deletions_pendientes_de_barrido: {
        Args: { p_limit?: number }
        Returns: {
          ficheros: Json
          ficheros_recolectados: number
          user_id: string
        }[]
      }
      aceptar_invitacion_de_academia: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      aceptar_mi_invitacion_de_academia: {
        Args: { p_member: string }
        Returns: string
      }
      adjuntar_comprobante_payout: {
        Args: { p_nombre: string; p_path: string; p_payout_id: string }
        Returns: undefined
      }
      admin_academias: {
        Args: Record<PropertyKey, never>
        Returns: {
          agreement_notes: string
          agreement_starts_on: string
          allow_public_offers: boolean
          alumnos: number
          brand_color: string
          commission_pct: number
          created_at: string
          description: string
          fixed_fee_amount: number
          fixed_fee_currency: string
          fixed_fee_period: string
          id: string
          included_free_classes: string
          ingresos_mes_por_moneda: Json
          invited_email: string
          name: string
          ofertas: number
          owner_email: string
          owner_id: string
          owner_name: string
          payout_country: string
          pending_changes: Json
          pending_changes_rejection: string
          policies_url: string
          reservas: number
          reservas_mes: number
          slug: string
          status: Database["public"]["Enums"]["academy_status"]
          tagline: string
          tutores: number
          ultima_reserva: string
          website: string
        }[]
      }
      admin_asignar_administrador: {
        Args: { p_academy: string; p_email: string }
        Returns: string
      }
      admin_bookings_by_category: {
        Args: { p_from?: string; p_to?: string }
        Returns: Json
      }
      admin_cambiar_estado_academia: {
        Args: { p_academy: string; p_estado: string }
        Returns: undefined
      }
      admin_clasificados_resumen: {
        Args: Record<PropertyKey, never>
        Returns: {
          activos: number
          activos_sin_postulacion: number
          category_id: string
          category_name: string
          con_postulacion: number
          horas_hasta_primera: number
          publicados: number
          reservados: number
          vencidos_sin_postulacion: number
        }[]
      }
      admin_comparativa_academias: {
        Args: { p_desde?: string; p_hasta?: string }
        Returns: Json
      }
      admin_contact_user: {
        Args: { p_message: string; p_report_id?: string; p_user_id: string }
        Returns: string
      }
      admin_conversation_reports: {
        Args: { p_limit?: number; p_pendientes?: boolean }
        Returns: {
          blocked_at: string
          blocked_reason: string
          conversation_id: string
          created_at: string
          handled_at: string
          handled_by: string
          handled_by_name: string
          id: string
          last_message_at: string
          message_count: number
          pair_bought: boolean
          reason: string
          reported_id: string
          reported_name: string
          reporter_id: string
          reporter_is_tutor: boolean
          reporter_name: string
        }[]
      }
      admin_eliminar_academia: {
        Args: { p_academy: string }
        Returns: undefined
      }
      admin_gmv_weekly: { Args: { p_weeks?: number }; Returns: Json }
      admin_guardar_academia: {
        Args: { p_datos: Json; p_id: string }
        Returns: string
      }
      admin_habilitar_grupales: {
        Args: { p_activo: boolean; p_tutor: string }
        Returns: boolean
      }
      admin_pedir_seguimiento: {
        Args: { p_paso: number; p_tutores: string[] }
        Returns: number
      }
      admin_report_thread: {
        Args: { p_limit?: number; p_report_id: string }
        Returns: {
          attachment_name: string
          body: string
          created_at: string
          from_reporter: boolean
          id: string
          sender_id: string
          sender_name: string
        }[]
      }
      admin_resolver_cambios_academia: {
        Args: { p_academy: string; p_aprobar: boolean; p_motivo: string }
        Returns: undefined
      }
      admin_retirar_clasificado: {
        Args: { p_id: string; p_motivo: string }
        Returns: undefined
      }
      admin_sacar_de_clase_grupal: {
        Args: { p_booking: string; p_motivo?: string }
        Returns: Json
      }
      admin_stats: { Args: { p_from?: string; p_to?: string }; Returns: Json }
      afinidad_peso_reciente: { Args: { p_cuando: string }; Returns: number }
      anonymize_account: { Args: { p_user_id: string }; Returns: Json }
      aplicar_credito: {
        Args: { p_booking_id: string; p_credit_id: string }
        Returns: Json
      }
      aplicar_ficha_tutor: {
        Args: { p_academy: string; p_datos: Json; p_tutor: string }
        Returns: undefined
      }
      asignacion_conflictos: {
        Args: {
          p_duracion?: number
          p_excluir?: string[]
          p_inicios: string[]
          p_product: string
          p_student: string
          p_tutor: string
        }
        Returns: {
          inicio: string
          motivo: string
        }[]
      }
      assign_tutor_tier: {
        Args: { p_tier_id: string; p_tutor_id: string }
        Returns: string
      }
      aterrizar_invitaciones_academia: {
        Args: { p_email: string; p_uid: string }
        Returns: number
      }
      avisar_clases_de_manana: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      avisar_clases_que_empiezan: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      avisar_creditos_por_expirar: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      avisar_mensaje_nuevo: {
        Args: { p_conversation: string; p_dest: string }
        Returns: undefined
      }
      avisar_payouts_sin_reclamar: {
        Args: { p_dias?: number }
        Returns: number
      }
      avisar_reservas_por_expirar: {
        Args: { p_horas?: number }
        Returns: number
      }
      build_payout_for_academy: {
        Args: {
          p_academy: string
          p_retention_days: number
          p_status?: Database["public"]["Enums"]["payout_status"]
        }
        Returns: string
      }
      build_payout_for_tutor: {
        Args: {
          p_retention_days: number
          p_status?: Database["public"]["Enums"]["payout_status"]
          p_tutor_id: string
        }
        Returns: string
      }
      caducar_clasificados: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      caducar_creditos: { Args: Record<PropertyKey, never>; Returns: Json }
      caducar_notificaciones: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      calendar_feed: { Args: { p_token: string }; Returns: Json }
      calendar_feed_token: { Args: Record<PropertyKey, never>; Returns: string }
      cancel_account_deletion: { Args: { p_user_id: string }; Returns: Json }
      cancel_booking: {
        Args: { p_booking_id: string; p_reason?: string }
        Returns: Json
      }
      cancelar_clase_grupal: {
        Args: { p_motivo?: string; p_product: string }
        Returns: number
      }
      cancelar_fecha_grupal: {
        Args: { p_group_class: string; p_motivo?: string }
        Returns: number
      }
      cancelar_grupales_sin_minimo: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      cargo_por_servicio: {
        Args: { p_base: number; p_pct: number }
        Returns: number
      }
      cerrar_clases_grupales_vacias: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      cerrar_clasificado: { Args: { p_id: string }; Returns: undefined }
      cierre_de_inscripcion: { Args: { p_product: string }; Returns: string }
      clasificado_admite: {
        Args: { p_dur: number; p_req: string; p_start: string }
        Returns: boolean
      }
      clasificado_max_postulaciones: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      clasificado_vigencia: {
        Args: Record<PropertyKey, never>
        Returns: string
      }
      clasificados_publicos: {
        Args: { p_category?: string; p_id?: string; p_limit?: number }
        Returns: {
          category_id: string
          category_name: string
          category_slug: string
          created_at: string
          detail: string
          expires_at: string
          goal: string
          id: string
          needed_by: string
          postulaciones: number
          slots: Json
          timezone: string
        }[]
      }
      close_expired_sessions: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      complete_session: { Args: { p_session_id: string }; Returns: string }
      comprar_regalo: {
        Args: {
          p_message?: string
          p_product_id: string
          p_recipient_email: string
        }
        Returns: string
      }
      conceder_admin: {
        Args: { p_actor: string; p_email: string }
        Returns: Json
      }
      conectar_cuenta_paypal: {
        Args: {
          p_email: string
          p_holder: string
          p_payer_id: string
          p_tutor: string
        }
        Returns: undefined
      }
      confirm_credit_booking: {
        Args: { p_booking_id: string; p_student: string }
        Returns: string
      }
      confirm_credit_order: {
        Args: { p_order_id: string; p_student: string }
        Returns: Json
      }
      confirm_gift_payment: {
        Args: {
          p_amount_charged?: number
          p_credit_id: string
          p_event_id?: string
          p_success?: boolean
        }
        Returns: string
      }
      confirm_order_payment: {
        Args: {
          p_amount_charged?: number
          p_event_id?: string
          p_order_id: string
          p_success?: boolean
        }
        Returns: Json
      }
      confirm_payment: {
        Args: {
          p_amount_charged?: number
          p_booking_id: string
          p_event_id?: string
          p_success?: boolean
        }
        Returns: string
      }
      confirm_simulated_order_payment: {
        Args: { p_order_id: string; p_success?: boolean }
        Returns: Json
      }
      confirm_simulated_payment: {
        Args: { p_booking_id: string; p_success?: boolean }
        Returns: string
      }
      conversation_of_booking: {
        Args: { p_booking_id: string }
        Returns: string
      }
      country_from_timezone: { Args: { p_tz: string }; Returns: string }
      crear_propuesta: {
        Args: {
          p_conversation: string
          p_note: string
          p_product: string
          p_request: string
          p_start: string
          p_student: string
          p_title: string
          p_tutor: string
        }
        Returns: string
      }
      create_booking: {
        Args: { p_product_id: string; p_slots: string[] }
        Returns: string
      }
      create_booking_line: {
        Args: {
          p_asignada?: boolean
          p_product_id: string
          p_slots: string[]
          p_student: string
        }
        Returns: string
      }
      create_order: { Args: { p_lines: Json }; Returns: string }
      credito_aplicable: {
        Args: {
          p_amount: number
          p_booking_currency: string
          p_booking_product: string
          p_consumed: number
          p_credit_currency: string
          p_credit_product: string
          p_gross: number
          p_kind: string
          p_num_sessions: number
          p_source: string
        }
        Returns: Json
      }
      creditos_disponibles: {
        Args: { p_booking_id: string }
        Returns: {
          credit_id: string
          cubre: number
          etiqueta: string
          kind: string
          motivo: string
          source: string
          usable: boolean
        }[]
      }
      cupos_apartados: { Args: { p_product: string }; Returns: number }
      cupos_libres: { Args: { p_product: string }; Returns: number }
      datos_de_cobro_del_tutor: { Args: { p_tutor: string }; Returns: Json }
      delete_manual_destination: { Args: { p_channel: string }; Returns: Json }
      descartar_plantilla_desconocida: {
        Args: { p_id: string }
        Returns: boolean
      }
      destino_connect: { Args: { p_payout_id: string }; Returns: string }
      disparar_correos_pendientes: {
        Args: Record<PropertyKey, never>
        Returns: undefined
      }
      emitir_credito_de_referido: {
        Args: { p_referido: string }
        Returns: string
      }
      encolar_comprobantes_huerfanos: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      enqueue_notification: {
        Args: {
          p_channel: string
          p_key: string
          p_payload: Json
          p_recipient: string
          p_template: string
          p_type: string
        }
        Returns: undefined
      }
      enqueue_refund: {
        Args: {
          p_amount: number
          p_key: string
          p_payment_id: string
          p_reason: string
        }
        Returns: undefined
      }
      es_admin_de_academia: { Args: { p_academy: string }; Returns: boolean }
      es_alumno_de_academia: { Args: { p_academy: string }; Returns: boolean }
      exclusivas_de_academia: {
        Args: { p_academy: string }
        Returns: {
          currency: string
          id: string
          price_amount: number
          pricing_model: string
          session_duration_min: number
          title: string
          tutor_name: string
        }[]
      }
      expire_stale_bookings: {
        Args: { p_acceptance_cutoff?: string; p_payment_cutoff?: string }
        Returns: Json
      }
      expulsar_de_clase_grupal: {
        Args: { p_group_class: string; p_motivo?: string; p_student: string }
        Returns: undefined
      }
      extend_session: {
        Args: { p_minutos?: number; p_session_id: string }
        Returns: Json
      }
      f_unaccent: { Args: { "": string }; Returns: string }
      find_open_order: { Args: { p_lines: Json }; Returns: string }
      fondeo_del_cobro: {
        Args: {
          p_credit_amount: number
          p_credit_provider: string
          p_credit_source: string
          p_credit_total: number
          p_gross_amount: number
          p_provider_cobro: string
          p_tutor_net_amount: number
        }
        Returns: Record<string, unknown>
      }
      franjas_validas: { Args: { p: Json }; Returns: boolean }
      gen_calendar_feed_token: {
        Args: Record<PropertyKey, never>
        Returns: string
      }
      generar_referencia_reserva: {
        Args: Record<PropertyKey, never>
        Returns: string
      }
      get_available_slots: {
        Args: { p_from?: string; p_product_id: string; p_to?: string }
        Returns: {
          slot_end: string
          slot_start: string
        }[]
      }
      gift_expiry_days: { Args: Record<PropertyKey, never>; Returns: number }
      google_calendar_eventos: {
        Args: { p_sesiones: string[]; p_user?: string }
        Returns: {
          booking_id: string
          con: string
          end_at: string
          estado: string
          refresh_token: string
          session_id: string
          soy_tutor: boolean
          start_at: string
          titulo: string
          user_id: string
        }[]
      }
      gotear_seguimientos: { Args: { p_tope: number }; Returns: number }
      grabacion_de_fecha: {
        Args: { p_group_class: string }
        Returns: {
          end_at: string
          room_name: string
        }[]
      }
      has_role: {
        Args: { _role: Database["public"]["Enums"]["app_role"] }
        Returns: boolean
      }
      hilo_grupal_caducado: { Args: { p_product: string }; Returns: boolean }
      home_stats: { Args: Record<PropertyKey, never>; Returns: Json }
      home_testimonials: {
        Args: { p_limit?: number }
        Returns: {
          author: string
          comment: string
          context: string
          id: string
          rating: number
        }[]
      }
      huecos_de_la_sesion: {
        Args: { p_from?: string; p_session_id: string; p_to?: string }
        Returns: {
          slot_end: string
          slot_start: string
        }[]
      }
      huecos_del_tutor: {
        Args: {
          p_from?: string
          p_product_id: string
          p_to?: string
          p_tutor: string
        }
        Returns: {
          slot_end: string
          slot_start: string
        }[]
      }
      inscritos_de_clase: {
        Args: { p_product: string }
        Returns: {
          avatar_path: string
          es_tutor: boolean
          nombre: string
          user_id: string
        }[]
      }
      inscritos_pagados: { Args: { p_product: string }; Returns: number }
      iso_utc: { Args: { p_momento: string }; Returns: string }
      join_group_class: { Args: { p_group_class: string }; Returns: Json }
      join_session: { Args: { p_session_id: string }; Returns: Json }
      liberar_credito_de_pago: {
        Args: { p_payment_id: string }
        Returns: number
      }
      listar_admins: {
        Args: Record<PropertyKey, never>
        Returns: {
          desde: string
          email: string
          nombre: string
          user_id: string
        }[]
      }
      manage_payout: {
        Args: {
          p_action: string
          p_canal?: string
          p_payout_id: string
          p_referencia?: string
        }
        Returns: string
      }
      manual_destination: { Args: { p_tutor_id: string }; Returns: Json }
      marcar_cobro_abierto: {
        Args: { p_booking_ids: string[] }
        Returns: number
      }
      marcar_cobro_regalo: {
        Args: {
          p_credit_id: string
          p_metadata?: Json
          p_provider_payment_id: string
        }
        Returns: boolean
      }
      marcar_cobro_regalo_abierto: {
        Args: { p_credit_id: string; p_provider: string }
        Returns: number
      }
      mark_conversation_read: {
        Args: { p_conversation_id: string }
        Returns: string
      }
      mark_notification: {
        Args: { p_id: string; p_ok: boolean }
        Returns: undefined
      }
      mask_person_name: { Args: { p_name: string }; Returns: string }
      mi_academia: { Args: Record<PropertyKey, never>; Returns: string }
      mi_academia_de_tutor: {
        Args: Record<PropertyKey, never>
        Returns: {
          academy_id: string
          academy_name: string
          academy_slug: string
          academy_status: Database["public"]["Enums"]["academy_status"]
          approval_status: Database["public"]["Enums"]["tutor_approval_status"]
          brand_color: string
          dado_de_baja: boolean
          logo_path: string
        }[]
      }
      mis_invitaciones_academia: {
        Args: Record<PropertyKey, never>
        Returns: {
          academy_id: string
          academy_name: string
          academy_slug: string
          invitada_el: string
          logo_path: string
          member_id: string
          motivo: string
          puede_aceptar: boolean
          rol: string
        }[]
      }
      my_account_deletion_state: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      my_calendar_feed_token: {
        Args: Record<PropertyKey, never>
        Returns: string
      }
      my_conversations: {
        Args: Record<PropertyKey, never>
        Returns: {
          blocked_at: string
          can_chat: boolean
          group_product_id: string
          has_booking: boolean
          id: string
          kind: string
          last_booking_id: string
          last_message_at: string
          last_product_title: string
          other_avatar_path: string
          other_id: string
          other_is_tutor: boolean
          other_name: string
          product_count: number
          session_count: number
        }[]
      }
      oferta_academia_imagen: { Args: { p_name: string }; Returns: boolean }
      open_conversation: { Args: { p_tutor_id: string }; Returns: string }
      order_lines_fingerprint: { Args: { p_lines: Json }; Returns: string }
      pair_booking_stats: {
        Args: { p_student_id: string; p_tutor_id: string }
        Returns: {
          has_booking: boolean
          product_count: number
          session_count: number
        }[]
      }
      pair_can_chat: {
        Args: { p_student_id: string; p_tutor_id: string }
        Returns: boolean
      }
      pair_has_booking: {
        Args: { p_student_id: string; p_tutor_id: string }
        Returns: boolean
      }
      pais_de_cobro_de: { Args: { p_uid: string }; Returns: string }
      pais_de_cobro_en_conflicto: { Args: { p_uid: string }; Returns: boolean }
      pais_de_cobro_por_zona: { Args: { p_timezone: string }; Returns: string }
      parte_del_tutor: {
        Args: { p_devuelto: number; p_gross: number; p_importe: number }
        Returns: number
      }
      payout_account_check: {
        Args: {
          p_account: string
          p_account_type: string
          p_bank_code: string
          p_branch: string
          p_country: string
          p_document: string
          p_document_type: string
        }
        Returns: string
      }
      payout_beneficiary: { Args: { p_payout_id: string }; Returns: Json }
      payout_beneficiary_stripe: {
        Args: { p_payout_id: string }
        Returns: Json
      }
      payout_beneficiary_wise: { Args: { p_payout_id: string }; Returns: Json }
      payout_identifier_beneficiary: {
        Args: { p_channel: string; p_payout_id: string }
        Returns: Json
      }
      payouts_backlog: { Args: Record<PropertyKey, never>; Returns: Json }
      pending_email_notifications: {
        Args: { p_limit?: number }
        Returns: {
          contexto: Json
          email: string
          id: string
          nombre: string
          payload: Json
          template: string
          timezone: string
          type: string
        }[]
      }
      politica_de_baja: { Args: { p_booking: string }; Returns: Json }
      postular_a_clasificado: {
        Args: {
          p_note: string
          p_product: string
          p_request: string
          p_start: string
        }
        Returns: string
      }
      pre_booking_message_cap: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      precio_vigente_grupal: { Args: { p_product: string }; Returns: number }
      process_notifications: { Args: Record<PropertyKey, never>; Returns: Json }
      process_pending_account_deletions: {
        Args: { p_limit?: number }
        Returns: Json
      }
      process_scheduled_payouts: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      proponer_clase: {
        Args: {
          p_conversation_id: string
          p_product_id: string
          p_start: string
        }
        Returns: string
      }
      proponer_reagenda: {
        Args: { p_new_start: string; p_session_id: string }
        Returns: string
      }
      publicar_clasificado: {
        Args: {
          p_category: string
          p_detail: string
          p_goal: string
          p_needed_by: string
          p_slots: Json
        }
        Returns: string
      }
      puede_ver_conversacion: {
        Args: { p_conversation_id: string }
        Returns: boolean
      }
      purge_contact_messages: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      purge_expired_messages: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      purge_tutor_views: { Args: Record<PropertyKey, never>; Returns: Json }
      quitar_credito: { Args: { p_booking_id: string }; Returns: Json }
      reagendar_clase_grupal: {
        Args: { p_group_class: string; p_nuevo_inicio: string }
        Returns: undefined
      }
      reclamar_mis_regalos: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      reclamar_regalos_por_correo: { Args: { p_user: string }; Returns: number }
      record_terms_acceptance: {
        Args: { p_locale?: string; p_version: string }
        Returns: undefined
      }
      record_tutor_view: {
        Args: { p_origen?: string; p_tutor_id: string }
        Returns: boolean
      }
      recording_allowed: { Args: { p_session_id: string }; Returns: boolean }
      reembolsar_con_credito: {
        Args: {
          p_delta: number
          p_key: string
          p_payment_id: string
          p_reason: string
          p_ya_devuelto: number
        }
        Returns: Json
      }
      referral_conversions_pending: {
        Args: { p_limit?: number }
        Returns: {
          audience: string
          email: string
          first_name: string
          profile_id: string
          referral_code: string
          rf_campaign_id: number
        }[]
      }
      referral_invitees: {
        Args: Record<PropertyKey, never>
        Returns: {
          converted_at: string
          display_name: string
          id: string
          rf_campaign_id: number
          signed_up_at: string
        }[]
      }
      refund_payment: {
        Args: { p_amount?: number; p_payment_id: string }
        Returns: Json
      }
      refunds_backlog: { Args: Record<PropertyKey, never>; Returns: Json }
      regalos_de_clase_a_saldo: {
        Args: { p_causa: string; p_product: string }
        Returns: number
      }
      regalos_de_grupales_cerradas: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      renunciar_fecha_grupal: { Args: { p_session: string }; Returns: Json }
      report_conversation: {
        Args: { p_conversation_id: string; p_reason: string }
        Returns: string
      }
      republicar_clasificado: { Args: { p_id: string }; Returns: undefined }
      request_account_deletion: { Args: { p_user_id: string }; Returns: Json }
      request_withdrawal: {
        Args: { p_retention_days?: number }
        Returns: string
      }
      reserva_tras_salir_del_grupo: {
        Args: { p_conversation_id: string }
        Returns: string
      }
      respond_booking: {
        Args: { p_accept: boolean; p_booking_id: string }
        Returns: string
      }
      responder_reagenda: {
        Args: { p_acepta: boolean; p_id: string }
        Returns: undefined
      }
      retirar_postulaciones: {
        Args: { p_motivo: string; p_request: string }
        Returns: undefined
      }
      revertir_regalo: {
        Args: { p_credit_id: string; p_motivo?: string }
        Returns: Json
      }
      review_document: {
        Args: { p_approve: boolean; p_doc_id: string; p_notes?: string }
        Returns: string
      }
      review_tutor: {
        Args: { p_approve: boolean; p_reason?: string; p_tutor_id: string }
        Returns: string
      }
      revocar_admin: {
        Args: { p_actor: string; p_user: string }
        Returns: Json
      }
      revoke_calendar_feed_token: {
        Args: Record<PropertyKey, never>
        Returns: boolean
      }
      run_payout_batch: { Args: { p_retention_days?: number }; Returns: Json }
      ruta_de_pago: {
        Args: { p_payee: string }
        Returns: {
          charge_providers: string[]
          created_at: string
          es_por_defecto: boolean
          id: string
          is_active: boolean
          notes: string | null
          payee_country: string | null
          payer_country: string | null
          payout_providers: string[]
          priority: number
          updated_at: string
        }
        SetofOptions: {
          from: "*"
          to: "payment_routing_rules"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      sacado_del_grupo: { Args: { p_booking: string }; Returns: boolean }
      search_product_ids_fuzzy: {
        Args: { p_limit?: number; p_q: string }
        Returns: {
          id: string
        }[]
      }
      send_conversation_message: {
        Args: { p_body: string; p_conversation_id: string }
        Returns: string
      }
      send_group_attachment: {
        Args: {
          p_attachment_name: string
          p_attachment_path: string
          p_attachment_size: number
          p_conversation_id: string
        }
        Returns: string
      }
      send_message: {
        Args: {
          p_attachment_name?: string
          p_attachment_path?: string
          p_attachment_size?: number
          p_body: string
          p_booking_id: string
        }
        Returns: string
      }
      session_access_window: {
        Args: { p_end: string; p_start: string }
        Returns: unknown
      }
      session_bootstrap: { Args: Record<PropertyKey, never>; Returns: Json }
      session_live_window: {
        Args: { p_end: string; p_start: string }
        Returns: unknown
      }
      set_account_suspended: {
        Args: {
          p_reason?: string
          p_report_id?: string
          p_suspended: boolean
          p_user_id: string
        }
        Returns: Json
      }
      set_charge_provider: {
        Args: { p_payment_id: string; p_provider: string }
        Returns: undefined
      }
      set_conversation_blocked: {
        Args: {
          p_blocked: boolean
          p_conversation_id: string
          p_reason?: string
        }
        Returns: boolean
      }
      set_tutor_badges: {
        Args: { p_badges: string[]; p_tutor_id: string }
        Returns: string[]
      }
      show_limit: { Args: Record<PropertyKey, never>; Returns: number }
      show_trgm: { Args: { "": string }; Returns: string[] }
      slugificar: { Args: { p: string }; Returns: string }
      soy_tutor_de_academia: {
        Args: Record<PropertyKey, never>
        Returns: boolean
      }
      student_learning_record: {
        Args: { p_from?: string; p_student_id?: string; p_to?: string }
        Returns: {
          alta: string
          alumno_nombre: string
          baja: Json
          canceladas: number
          codigo_referido: string
          correo: string
          credito_disponible: Json
          gastado: Json
          intereses: Json
          medios_de_pago: Json
          no_shows: number
          nota_media: number
          objetivo: string
          onboarding_completo: boolean
          pagos: number
          primera_clase: string
          proxima_clase: string
          resenas: number
          reservas: number
          reservas_detalle: Json
          student_id: string
          suspendido: boolean
          suspension: Json
          telefono: string
          terminos: Json
          tomadas: number
          tutores: Json
          tutores_distintos: number
          ultima_clase: string
          vino_referido: boolean
          zona_horaria: string
        }[]
      }
      student_tutor_affinity: {
        Args: { p_limit?: number }
        Returns: {
          avatar_path: string
          compras: number
          display_name: string
          headline: string
          mi_nota: number
          rating_avg: number
          rating_count: number
          score: number
          sesiones: number
          tutor_id: string
          ultima_vez: string
          vistas: number
          vistas_clase: number
        }[]
      }
      submit_document: {
        Args: {
          p_doc_type: string
          p_draft?: boolean
          p_link_url?: string
          p_storage_path?: string
        }
        Returns: string
      }
      submit_documents_for_review: {
        Args: Record<PropertyKey, never>
        Returns: string
      }
      submit_review: {
        Args: {
          p_booking_id: string
          p_comment?: string
          p_rating: number
          p_sign?: boolean
        }
        Returns: string
      }
      texto_con_contacto: { Args: { p: string }; Returns: boolean }
      tutor_balance: { Args: { p_retention_days?: number }; Returns: Json }
      tutor_pedir_dia_libre: {
        Args: {
          p_desde?: string
          p_fecha: string
          p_hasta?: string
          p_motivo?: string
        }
        Returns: string
      }
      tutor_response_time: { Args: { p_tutor_id: string }; Returns: number }
      tutor_students: {
        Args: { p_student_id?: string }
        Returns: {
          avatar_path: string
          full_name: string
          student_id: string
          timezone: string
        }[]
      }
      tutor_teaching_record: {
        Args: { p_from?: string; p_to?: string; p_tutor_id?: string }
        Returns: {
          academia: string
          alta: string
          alumnos: Json
          alumnos_distintos: number
          aprobado: boolean
          aprobado_el: string
          baja: Json
          canceladas: number
          categorias: Json
          correo: string
          cuenta_configurada: boolean
          cuenta_pais: string
          cuenta_ultimos4: string
          documentos: Json
          estado_aprobacion: string
          franjas_disponibles: number
          generado: Json
          identidad: string
          impartidas: number
          mentorias_detalle: Json
          mentorias_publicadas: number
          metodo_de_cobro: string
          moneda: string
          nivel: string
          no_shows: number
          nombre_publico: string
          nota_media: number
          notas_aprobacion: string
          payouts: Json
          precio_desde: number
          precio_hasta: number
          primera_clase: string
          proxima_clase: string
          redes: Json
          resenas: number
          suspendido: boolean
          suspension: Json
          telefono: string
          terminos: Json
          tier: string
          tier_split_pct: number
          titular: string
          tutor_id: string
          tutor_nombre: string
          ultima_clase: string
          zona_horaria: string
        }[]
      }
      unread_conversation_counts: {
        Args: Record<PropertyKey, never>
        Returns: {
          conversation_id: string
          last_message_at: string
          unread: number
        }[]
      }
      upsert_manual_destination: {
        Args: { p_channel: string; p_handle: string; p_holder_name: string }
        Returns: Json
      }
      upsert_payout_account: {
        Args: {
          p_account?: string
          p_account_type?: string
          p_address_line?: string
          p_bank_code: string
          p_branch?: string
          p_city?: string
          p_dob?: string
          p_document?: string
          p_document_type: string
          p_first_name: string
          p_last_name: string
          p_phone?: string
          p_postcode?: string
          p_state?: string
          p_tos_ip?: string
        }
        Returns: Json
      }
      uuid_o_nulo: { Args: { p_texto: string }; Returns: string }
      wise_puede_pagar_a: { Args: { p_tutor: string }; Returns: boolean }
    }
    Enums: {
      academy_status: "draft" | "active" | "suspended"
      account_deletion_request_status: "pending" | "completed" | "cancelled"
      app_role: "alumno" | "tutor" | "admin"
      availability_exception_type: "block" | "open"
      booking_status:
        | "pending_payment"
        | "pending_acceptance"
        | "confirmed"
        | "in_progress"
        | "completed"
        | "cancelled"
        | "refunded"
      contact_delivery_status: "pending" | "sent" | "failed"
      contact_request_kind: "mensaje" | "documentos" | "capturas"
      document_status: "pending" | "approved" | "rejected" | "draft"
      identity_verification_status:
        | "not_submitted"
        | "pending"
        | "approved"
        | "rejected"
      notification_status: "pending" | "sent" | "failed"
      order_status: "pending_payment" | "paid" | "cancelled"
      payment_status:
        | "pending"
        | "authorized"
        | "paid"
        | "failed"
        | "partially_refunded"
        | "refunded"
      payout_status:
        | "pending"
        | "scheduled"
        | "processing"
        | "paid"
        | "failed"
        | "on_hold"
      pricing_model: "per_session" | "per_hour" | "per_package" | "group"
      product_status: "draft" | "active" | "paused" | "archived"
      refund_request_status: "pending" | "refunded" | "skipped" | "failed"
      session_status:
        | "scheduled"
        | "in_progress"
        | "completed"
        | "cancelled"
        | "no_show"
      social_resource_audience: "all" | "approved" | "tiers" | "tutors"
      teaching_level: "basico" | "intermedio" | "avanzado"
      tutor_approval_status: "pending" | "approved" | "rejected" | "suspended"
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
  graphql_public: {
    Enums: {},
  },
  public: {
    Enums: {
      academy_status: ["draft", "active", "suspended"],
      account_deletion_request_status: ["pending", "completed", "cancelled"],
      app_role: ["alumno", "tutor", "admin"],
      availability_exception_type: ["block", "open"],
      booking_status: [
        "pending_payment",
        "pending_acceptance",
        "confirmed",
        "in_progress",
        "completed",
        "cancelled",
        "refunded",
      ],
      contact_delivery_status: ["pending", "sent", "failed"],
      contact_request_kind: ["mensaje", "documentos", "capturas"],
      document_status: ["pending", "approved", "rejected", "draft"],
      identity_verification_status: [
        "not_submitted",
        "pending",
        "approved",
        "rejected",
      ],
      notification_status: ["pending", "sent", "failed"],
      order_status: ["pending_payment", "paid", "cancelled"],
      payment_status: [
        "pending",
        "authorized",
        "paid",
        "failed",
        "partially_refunded",
        "refunded",
      ],
      payout_status: [
        "pending",
        "scheduled",
        "processing",
        "paid",
        "failed",
        "on_hold",
      ],
      pricing_model: ["per_session", "per_hour", "per_package", "group"],
      product_status: ["draft", "active", "paused", "archived"],
      refund_request_status: ["pending", "refunded", "skipped", "failed"],
      session_status: [
        "scheduled",
        "in_progress",
        "completed",
        "cancelled",
        "no_show",
      ],
      social_resource_audience: ["all", "approved", "tiers", "tutors"],
      teaching_level: ["basico", "intermedio", "avanzado"],
      tutor_approval_status: ["pending", "approved", "rejected", "suspended"],
    },
  },
} as const
