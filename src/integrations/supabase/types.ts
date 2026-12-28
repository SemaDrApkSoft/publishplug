export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

// PostgreSQL checks constrain design types even though the columns are text.
type DesignType = "cover" | "interior" | "ebook" | "general"

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "17.1"
  }
  public: {
    Tables: {
      book_briefs: {
        Row: {
          answers: NonNullable<Json>
          project_id: string
          submitted_at: string | null
          updated_at: string
          updated_by: string | null
        }
        ComputedFields: never
        Insert: {
          answers?: NonNullable<Json>
          project_id: string
          submitted_at?: string | null
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          answers?: NonNullable<Json>
          project_id?: string
          submitted_at?: string | null
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "book_briefs_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: true
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
        ]
      }
      book_print_rates: {
        Row: {
          binding: string
          paper: string
          per_copy_minor: number
          per_page_minor: number
          project_id: string
          trim_size: string
        }
        ComputedFields: never
        Insert: {
          binding: string
          paper: string
          per_copy_minor: number
          per_page_minor: number
          project_id: string
          trim_size: string
        }
        Update: {
          binding?: string
          paper?: string
          per_copy_minor?: number
          per_page_minor?: number
          project_id?: string
          trim_size?: string
        }
        Relationships: [
          {
            foreignKeyName: "book_print_rates_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: true
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
        ]
      }
      book_stage_overrides: {
        Row: {
          actor_id: string | null
          created_at: string
          from_stage: Database["public"]["Enums"]["project_stage"]
          id: string
          project_id: string
          reason: string
          to_stage: Database["public"]["Enums"]["project_stage"]
        }
        ComputedFields: never
        Insert: {
          actor_id?: string | null
          created_at?: string
          from_stage: Database["public"]["Enums"]["project_stage"]
          id?: string
          project_id: string
          reason: string
          to_stage: Database["public"]["Enums"]["project_stage"]
        }
        Update: {
          actor_id?: string | null
          created_at?: string
          from_stage?: Database["public"]["Enums"]["project_stage"]
          id?: string
          project_id?: string
          reason?: string
          to_stage?: Database["public"]["Enums"]["project_stage"]
        }
        Relationships: [
          {
            foreignKeyName: "book_stage_overrides_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
        ]
      }
      book_team_owners: {
        Row: {
          assigned_at: string
          assigned_by: string | null
          project_id: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          assigned_at?: string
          assigned_by?: string | null
          project_id: string
          user_id: string
        }
        Update: {
          assigned_at?: string
          assigned_by?: string | null
          project_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "book_team_owners_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: true
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
        ]
      }
      checkout_settings: {
        Row: {
          allow_live_paystack: boolean
          allow_test_payments: boolean
          id: boolean
        }
        ComputedFields: never
        Insert: {
          allow_live_paystack?: boolean
          allow_test_payments?: boolean
          id?: boolean
        }
        Update: {
          allow_live_paystack?: boolean
          allow_test_payments?: boolean
          id?: boolean
        }
        Relationships: []
      }
      design_choices: {
        Row: {
          confirmed_at: string | null
          design_type: DesignType
          note: string
          project_id: string
          sample_id: string
        }
        ComputedFields: never
        Insert: {
          confirmed_at?: string | null
          design_type: DesignType
          note?: string
          project_id: string
          sample_id: string
        }
        Update: {
          confirmed_at?: string | null
          design_type?: DesignType
          note?: string
          project_id?: string
          sample_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "design_choices_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "design_choices_sample_id_fkey"
            columns: ["sample_id"]
            isOneToOne: false
            referencedRelation: "project_files"
            referencedColumns: ["id"]
          },
        ]
      }
      edited_manuscripts: {
        Row: {
          delivered_at: string
          delivered_by: string
          delivery_note: string
          file_name: string
          id: string
          project_id: string
          review_note: string | null
          reviewed_at: string | null
          service_code: string
          status: string
          storage_path: string
          version: number
        }
        ComputedFields: never
        Insert: {
          delivered_at?: string
          delivered_by: string
          delivery_note?: string
          file_name: string
          id?: string
          project_id: string
          review_note?: string | null
          reviewed_at?: string | null
          service_code: string
          status?: string
          storage_path: string
          version: number
        }
        Update: {
          delivered_at?: string
          delivered_by?: string
          delivery_note?: string
          file_name?: string
          id?: string
          project_id?: string
          review_note?: string | null
          reviewed_at?: string | null
          service_code?: string
          status?: string
          storage_path?: string
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "edited_manuscripts_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "edited_manuscripts_service_code_fkey"
            columns: ["service_code"]
            isOneToOne: false
            referencedRelation: "services"
            referencedColumns: ["code"]
          },
        ]
      }
      interviewee_consents: {
        Row: {
          created_at: string
          form_name: string | null
          form_path: string | null
          full_name: string
          id: string
          project_id: string
          signed_at: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          form_name?: string | null
          form_path?: string | null
          full_name: string
          id?: string
          project_id: string
          signed_at?: string | null
        }
        Update: {
          created_at?: string
          form_name?: string | null
          form_path?: string | null
          full_name?: string
          id?: string
          project_id?: string
          signed_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "interviewee_consents_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
        ]
      }
      isbn_requests: {
        Row: {
          barcode_file_id: string | null
          created_at: string
          format: string
          id: string
          isbn: string | null
          notes: string
          project_id: string
          status: string
        }
        ComputedFields: never
        Insert: {
          barcode_file_id?: string | null
          created_at?: string
          format: string
          id?: string
          isbn?: string | null
          notes?: string
          project_id: string
          status?: string
        }
        Update: {
          barcode_file_id?: string | null
          created_at?: string
          format?: string
          id?: string
          isbn?: string | null
          notes?: string
          project_id?: string
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "isbn_requests_barcode_file_id_fkey"
            columns: ["barcode_file_id"]
            isOneToOne: false
            referencedRelation: "project_files"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "isbn_requests_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
        ]
      }
      launch_item_history: {
        Row: {
          action: string
          actor_id: string | null
          actor_name: string
          changed_at: string
          changes: NonNullable<Json>
          id: number
          item_id: string
          item_title: string
          project_id: string
        }
        ComputedFields: never
        Insert: {
          action: string
          actor_id?: string | null
          actor_name: string
          changed_at?: string
          changes: NonNullable<Json>
          id?: never
          item_id: string
          item_title: string
          project_id: string
        }
        Update: {
          action?: string
          actor_id?: string | null
          actor_name?: string
          changed_at?: string
          changes?: NonNullable<Json>
          id?: never
          item_id?: string
          item_title?: string
          project_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "launch_item_history_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
        ]
      }
      launch_items: {
        Row: {
          assigned_to: string
          created_at: string
          created_by: string | null
          details: string
          due_date: string | null
          id: string
          kind: string
          project_id: string
          status: string
          title: string
        }
        ComputedFields: never
        Insert: {
          assigned_to?: string
          created_at?: string
          created_by?: string | null
          details?: string
          due_date?: string | null
          id?: string
          kind: string
          project_id: string
          status?: string
          title: string
        }
        Update: {
          assigned_to?: string
          created_at?: string
          created_by?: string | null
          details?: string
          due_date?: string | null
          id?: string
          kind?: string
          project_id?: string
          status?: string
          title?: string
        }
        Relationships: [
          {
            foreignKeyName: "launch_items_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
        ]
      }
      manual_payment_preview_authors: {
        Row: {
          user_id: string
        }
        ComputedFields: never
        Insert: {
          user_id: string
        }
        Update: {
          user_id?: string
        }
        Relationships: []
      }
      manual_payment_requests: {
        Row: {
          amount_minor: number
          book_id: string
          created_at: string
          decision: string
          id: string
          kind: string
          owner_id: string
          payment_id: string | null
          quote_snapshot: NonNullable<Json>
          receipt_path: string
          review_note: string | null
          reviewed_at: string | null
          reviewer_id: string | null
          selections: Json | null
          transfer_reference: string
        }
        ComputedFields: never
        Insert: {
          amount_minor: number
          book_id: string
          created_at?: string
          decision?: string
          id?: string
          kind: string
          owner_id: string
          payment_id?: string | null
          quote_snapshot: NonNullable<Json>
          receipt_path: string
          review_note?: string | null
          reviewed_at?: string | null
          reviewer_id?: string | null
          selections?: Json | null
          transfer_reference: string
        }
        Update: {
          amount_minor?: number
          book_id?: string
          created_at?: string
          decision?: string
          id?: string
          kind?: string
          owner_id?: string
          payment_id?: string | null
          quote_snapshot?: NonNullable<Json>
          receipt_path?: string
          review_note?: string | null
          reviewed_at?: string | null
          reviewer_id?: string | null
          selections?: Json | null
          transfer_reference?: string
        }
        Relationships: [
          {
            foreignKeyName: "manual_payment_requests_book_id_fkey"
            columns: ["book_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "manual_payment_requests_payment_id_fkey"
            columns: ["payment_id"]
            isOneToOne: false
            referencedRelation: "payments"
            referencedColumns: ["id"]
          },
        ]
      }
      manuscript_snapshots: {
        Row: {
          content: NonNullable<Json>
          created_at: string
          id: string
          manuscript_updated_at: string
          project_id: string
          word_count: number
        }
        ComputedFields: never
        Insert: {
          content: NonNullable<Json>
          created_at?: string
          id?: string
          manuscript_updated_at: string
          project_id: string
          word_count: number
        }
        Update: {
          content?: NonNullable<Json>
          created_at?: string
          id?: string
          manuscript_updated_at?: string
          project_id?: string
          word_count?: number
        }
        Relationships: [
          {
            foreignKeyName: "manuscript_snapshots_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
        ]
      }
      manuscripts: {
        Row: {
          content: NonNullable<Json>
          project_id: string
          updated_at: string
          updated_by: string | null
          word_count: number
        }
        ComputedFields: never
        Insert: {
          content?: NonNullable<Json>
          project_id: string
          updated_at?: string
          updated_by?: string | null
          word_count?: number
        }
        Update: {
          content?: NonNullable<Json>
          project_id?: string
          updated_at?: string
          updated_by?: string | null
          word_count?: number
        }
        Relationships: [
          {
            foreignKeyName: "manuscripts_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: true
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
        ]
      }
      messages: {
        Row: {
          body: string
          created_at: string
          id: string
          project_id: string
          sender_id: string
        }
        ComputedFields: never
        Insert: {
          body: string
          created_at?: string
          id?: string
          project_id: string
          sender_id?: string
        }
        Update: {
          body?: string
          created_at?: string
          id?: string
          project_id?: string
          sender_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "messages_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
        ]
      }
      orders: {
        Row: {
          additional_payment_id: string | null
          assignee_id: string | null
          created_at: string
          id: string
          in_package: boolean
          price: number | null
          print_page_count: number | null
          project_id: string
          quantity: number
          service_code: string
          status: Database["public"]["Enums"]["order_status"]
          tier: string | null
          unit_price: number | null
        }
        ComputedFields: never
        Insert: {
          additional_payment_id?: string | null
          assignee_id?: string | null
          created_at?: string
          id?: string
          in_package?: boolean
          price?: number | null
          print_page_count?: number | null
          project_id: string
          quantity?: number
          service_code: string
          status?: Database["public"]["Enums"]["order_status"]
          tier?: string | null
          unit_price?: number | null
        }
        Update: {
          additional_payment_id?: string | null
          assignee_id?: string | null
          created_at?: string
          id?: string
          in_package?: boolean
          price?: number | null
          print_page_count?: number | null
          project_id?: string
          quantity?: number
          service_code?: string
          status?: Database["public"]["Enums"]["order_status"]
          tier?: string | null
          unit_price?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "orders_additional_payment_id_fkey"
            columns: ["additional_payment_id"]
            isOneToOne: false
            referencedRelation: "payments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "orders_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "orders_service_code_fkey"
            columns: ["service_code"]
            isOneToOne: false
            referencedRelation: "services"
            referencedColumns: ["code"]
          },
        ]
      }
      payments: {
        Row: {
          additional_checkout_id: string | null
          amount: number
          card_brand: string
          card_last4: string
          created_at: string
          currency: string
          id: string
          owner_id: string
          payment_method: string
          project_id: string
          reference: string
          status: string
          test_mode: boolean
        }
        ComputedFields: never
        Insert: {
          additional_checkout_id?: string | null
          amount: number
          card_brand: string
          card_last4: string
          created_at?: string
          currency?: string
          id?: string
          owner_id: string
          payment_method?: string
          project_id: string
          reference: string
          status?: string
          test_mode?: boolean
        }
        Update: {
          additional_checkout_id?: string | null
          amount?: number
          card_brand?: string
          card_last4?: string
          created_at?: string
          currency?: string
          id?: string
          owner_id?: string
          payment_method?: string
          project_id?: string
          reference?: string
          status?: string
          test_mode?: boolean
        }
        Relationships: [
          {
            foreignKeyName: "payments_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
        ]
      }
      paystack_checkouts: {
        Row: {
          amount_minor: number
          authorization_url: string | null
          book_id: string
          created_at: string
          id: string
          kind: string
          owner_id: string
          payment_id: string | null
          provider_mode: string
          provider_transaction_id: string | null
          requires_review: boolean
          selections: Json | null
          snapshot: NonNullable<Json>
        }
        ComputedFields: never
        Insert: {
          amount_minor: number
          authorization_url?: string | null
          book_id: string
          created_at?: string
          id?: string
          kind: string
          owner_id: string
          payment_id?: string | null
          provider_mode?: string
          provider_transaction_id?: string | null
          requires_review?: boolean
          selections?: Json | null
          snapshot: NonNullable<Json>
        }
        Update: {
          amount_minor?: number
          authorization_url?: string | null
          book_id?: string
          created_at?: string
          id?: string
          kind?: string
          owner_id?: string
          payment_id?: string | null
          provider_mode?: string
          provider_transaction_id?: string | null
          requires_review?: boolean
          selections?: Json | null
          snapshot?: NonNullable<Json>
        }
        Relationships: [
          {
            foreignKeyName: "paystack_checkouts_book_id_fkey"
            columns: ["book_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "paystack_checkouts_payment_id_fkey"
            columns: ["payment_id"]
            isOneToOne: false
            referencedRelation: "payments"
            referencedColumns: ["id"]
          },
        ]
      }
      paystack_preview_authors: {
        Row: {
          user_id: string
        }
        ComputedFields: never
        Insert: {
          user_id: string
        }
        Update: {
          user_id?: string
        }
        Relationships: []
      }
      paystack_server_credentials: {
        Row: {
          id: boolean
          live_proof_hash: string | null
          proof_hash: string
        }
        ComputedFields: never
        Insert: {
          id?: boolean
          live_proof_hash?: string | null
          proof_hash: string
        }
        Update: {
          id?: boolean
          live_proof_hash?: string | null
          proof_hash?: string
        }
        Relationships: []
      }
      print_specs: {
        Row: {
          binding: string
          checks: NonNullable<Json>
          page_count: number
          paper: string
          project_id: string
          trim_size: string
          updated_at: string
          updated_by: string | null
        }
        ComputedFields: never
        Insert: {
          binding?: string
          checks?: NonNullable<Json>
          page_count?: number
          paper?: string
          project_id: string
          trim_size?: string
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          binding?: string
          checks?: NonNullable<Json>
          page_count?: number
          paper?: string
          project_id?: string
          trim_size?: string
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "print_specs_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: true
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
        ]
      }
      profiles: {
        Row: {
          created_at: string
          full_name: string | null
          id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          full_name?: string | null
          id: string
        }
        Update: {
          created_at?: string
          full_name?: string | null
          id?: string
        }
        Relationships: []
      }
      project_files: {
        Row: {
          created_at: string
          design_type: DesignType | null
          id: string
          kind: string
          name: string
          project_id: string
          review_note: string | null
          review_status: string | null
          reviewed_at: string | null
          size_bytes: number | null
          storage_path: string
          uploaded_by: string
          version: number
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          design_type?: DesignType | null
          id?: string
          kind: string
          name: string
          project_id: string
          review_note?: string | null
          review_status?: string | null
          reviewed_at?: string | null
          size_bytes?: number | null
          storage_path: string
          uploaded_by?: string
          version?: number
        }
        Update: {
          created_at?: string
          design_type?: DesignType | null
          id?: string
          kind?: string
          name?: string
          project_id?: string
          review_note?: string | null
          review_status?: string | null
          reviewed_at?: string | null
          size_bytes?: number | null
          storage_path?: string
          uploaded_by?: string
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "project_files_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
        ]
      }
      projects: {
        Row: {
          ai_assisted: boolean
          audio_hours: number
          author_name: string | null
          binding: string
          created_at: string
          deletion_started_at: string | null
          genre: string | null
          id: string
          language: string
          launch_date: string | null
          notes: string | null
          owner_id: string
          package: string | null
          package_tier: string
          page_count_est: number | null
          paper: string
          publishing_checks: NonNullable<Json>
          rights_confirmed: boolean
          source_type: Database["public"]["Enums"]["source_type"]
          stage: Database["public"]["Enums"]["project_stage"]
          subtitle: string | null
          title: string
          trim_size: string
          updated_at: string
          website_preview_url: string | null
          word_count: number
        }
        ComputedFields: never
        Insert: {
          ai_assisted?: boolean
          audio_hours?: number
          author_name?: string | null
          binding?: string
          created_at?: string
          deletion_started_at?: string | null
          genre?: string | null
          id?: string
          language?: string
          launch_date?: string | null
          notes?: string | null
          owner_id?: string
          package?: string | null
          package_tier?: string
          page_count_est?: number | null
          paper?: string
          publishing_checks?: NonNullable<Json>
          rights_confirmed?: boolean
          source_type?: Database["public"]["Enums"]["source_type"]
          stage?: Database["public"]["Enums"]["project_stage"]
          subtitle?: string | null
          title: string
          trim_size?: string
          updated_at?: string
          website_preview_url?: string | null
          word_count?: number
        }
        Update: {
          ai_assisted?: boolean
          audio_hours?: number
          author_name?: string | null
          binding?: string
          created_at?: string
          deletion_started_at?: string | null
          genre?: string | null
          id?: string
          language?: string
          launch_date?: string | null
          notes?: string | null
          owner_id?: string
          package?: string | null
          package_tier?: string
          page_count_est?: number | null
          paper?: string
          publishing_checks?: NonNullable<Json>
          rights_confirmed?: boolean
          source_type?: Database["public"]["Enums"]["source_type"]
          stage?: Database["public"]["Enums"]["project_stage"]
          subtitle?: string | null
          title?: string
          trim_size?: string
          updated_at?: string
          website_preview_url?: string | null
          word_count?: number
        }
        Relationships: []
      }
      services: {
        Row: {
          active: boolean
          base_price: number | null
          code: string
          description: string | null
          module: string
          name: string
          premium_price: number | null
          price_note: string | null
          pricing_type: Database["public"]["Enums"]["pricing_type"]
          sort_order: number
        }
        ComputedFields: never
        Insert: {
          active?: boolean
          base_price?: number | null
          code: string
          description?: string | null
          module: string
          name: string
          premium_price?: number | null
          price_note?: string | null
          pricing_type: Database["public"]["Enums"]["pricing_type"]
          sort_order?: number
        }
        Update: {
          active?: boolean
          base_price?: number | null
          code?: string
          description?: string | null
          module?: string
          name?: string
          premium_price?: number | null
          price_note?: string | null
          pricing_type?: Database["public"]["Enums"]["pricing_type"]
          sort_order?: number
        }
        Relationships: []
      }
      store_submissions: {
        Row: {
          created_at: string
          format: string
          id: string
          listing_url: string | null
          notes: string
          project_id: string
          status: string
          store: string
          submitted_on: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          format: string
          id?: string
          listing_url?: string | null
          notes?: string
          project_id: string
          status?: string
          store: string
          submitted_on?: string | null
        }
        Update: {
          created_at?: string
          format?: string
          id?: string
          listing_url?: string | null
          notes?: string
          project_id?: string
          status?: string
          store?: string
          submitted_on?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "store_submissions_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
        ]
      }
      transcript_corrections: {
        Row: {
          created_at: string
          created_by: string | null
          id: string
          note: string
          resolution: string | null
          resolved_at: string | null
          resolved_by: string | null
          transcript_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by?: string | null
          id?: string
          note: string
          resolution?: string | null
          resolved_at?: string | null
          resolved_by?: string | null
          transcript_id: string
        }
        Update: {
          created_at?: string
          created_by?: string | null
          id?: string
          note?: string
          resolution?: string | null
          resolved_at?: string | null
          resolved_by?: string | null
          transcript_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "transcript_corrections_transcript_id_fkey"
            columns: ["transcript_id"]
            isOneToOne: false
            referencedRelation: "transcripts"
            referencedColumns: ["id"]
          },
        ]
      }
      transcripts: {
        Row: {
          added_at: string | null
          approved_at: string | null
          content: string
          created_at: string
          created_by: string | null
          id: string
          project_id: string
          review_note: string
          reviewed_at: string | null
          source_file_id: string | null
          status: string
          title: string
          updated_at: string
          updated_by: string | null
          word_count: number
        }
        ComputedFields: never
        Insert: {
          added_at?: string | null
          approved_at?: string | null
          content?: string
          created_at?: string
          created_by?: string | null
          id?: string
          project_id: string
          review_note?: string
          reviewed_at?: string | null
          source_file_id?: string | null
          status?: string
          title: string
          updated_at?: string
          updated_by?: string | null
          word_count?: number
        }
        Update: {
          added_at?: string | null
          approved_at?: string | null
          content?: string
          created_at?: string
          created_by?: string | null
          id?: string
          project_id?: string
          review_note?: string
          reviewed_at?: string | null
          source_file_id?: string | null
          status?: string
          title?: string
          updated_at?: string
          updated_by?: string | null
          word_count?: number
        }
        Relationships: [
          {
            foreignKeyName: "transcripts_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "transcripts_source_file_id_fkey"
            columns: ["source_file_id"]
            isOneToOne: false
            referencedRelation: "project_files"
            referencedColumns: ["id"]
          },
        ]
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
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      add_interviewee: {
        Args: { p_book: string; p_name: string }
        Returns: string
      }
      add_transcript_to_manuscript: {
        Args: { _transcript_id: string }
        Returns: {
          content: NonNullable<Json>
          project_id: string
          updated_at: string
          updated_by: string | null
          word_count: number
        }
        SetofOptions: {
          from: "*"
          to: "manuscripts"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      additional_service_catalog: {
        Args: { p_book_id: string }
        Returns: {
          base_price: number
          code: string
          default_quantity: number
          description: string
          max_quantity: number
          name: string
          premium_price: number
          pricing_type: Database["public"]["Enums"]["pricing_type"]
        }[]
      }
      assert_interview_consent: { Args: { p_book: string }; Returns: undefined }
      assign_book_team_owner: {
        Args: {
          p_expected_owner: string | null
          p_project_id: string
          p_user_id: string | null
        }
        Returns: undefined
      }
      begin_draft_deletion: { Args: { p_book: string }; Returns: Json }
      book_has_editing_service: {
        Args: { book_id: string; code: string }
        Returns: boolean
      }
      book_isbn_allowance: {
        Args: { p_book: string }
        Returns: {
          additional_slots: number
          package_format: string | null
        }[]
      }
      can_access_project_path: { Args: { _path: string }; Returns: boolean }
      can_edit_project: { Args: { _project_id: string }; Returns: boolean }
      can_manage_interview_consent: {
        Args: { p_delete: boolean; p_path: string }
        Returns: boolean
      }
      can_read_manual_receipt: { Args: { p_path: string }; Returns: boolean }
      can_remove_manual_receipt: { Args: { p_path: string }; Returns: boolean }
      confirm_design_choices: {
        Args: { p_project_id: string; p_sample_ids: string[] }
        Returns: undefined
      }
      confirm_paystack_payment: {
        Args: {
          p_amount: number
          p_brand: string
          p_intent: string
          p_last4: string
          p_mode?: string
          p_proof: string
          p_transaction: string
        }
        Returns: string
      }
      deliver_edited_manuscript: {
        Args: {
          book_id: string
          code: string
          note?: string
          object_path: string
          original_name: string
        }
        Returns: string
      }
      design_sample_in_use: { Args: { p_path: string }; Returns: boolean }
      draft_deletion_files: {
        Args: { p_book: string; p_owner: string }
        Returns: {
          bucket_id: string
          object_path: string
        }[]
      }
      draft_file_book: {
        Args: { p_bucket: string; p_path: string }
        Returns: string
      }
      draft_file_cleanup_allowed: {
        Args: { p_bucket: string; p_path: string }
        Returns: boolean
      }
      draft_file_upload_allowed: {
        Args: { p_bucket: string; p_path: string }
        Returns: boolean
      }
      finish_draft_deletion: { Args: { p_book: string }; Returns: undefined }
      flag_transcript_correction: {
        Args: { p_note: string; p_transcript: string; p_updated_at: string }
        Returns: string
      }
      get_manual_payment_preview: { Args: { p_book: string }; Returns: Json }
      get_paystack_payment: {
        Args: { p_intent: string; p_mode?: string; p_proof: string; p_url?: string }
        Returns: Json
      }
      has_role: {
        Args: {
          _role: Database["public"]["Enums"]["app_role"]
          _user_id: string
        }
        Returns: boolean
      }
      interview_payment_pending: { Args: { p_book: string }; Returns: boolean }
      is_project_owner: { Args: { _project_id: string }; Returns: boolean }
      is_staff: { Args: { _user_id: string }; Returns: boolean }
      list_book_team_owners: {
        Args: Record<PropertyKey, never>
        Returns: {
          display_name: string
          project_id: string
          user_id: string
        }[]
      }
      list_manual_payment_reviews: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      list_paystack_reconciliation: {
        Args: { p_mode?: string }
        Returns: {
          amount_minor: number
          book_id: string
          created_at: string
          id: string
          kind: string
          requires_review: boolean
          title: string
        }[]
      }
      list_team_role_accounts: {
        Args: Record<PropertyKey, never>
        Returns: {
          display_name: string
          email: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }[]
      }
      lock_interview_consent_edit: {
        Args: { p_book: string }
        Returns: undefined
      }
      manual_payment_preview_enabled: {
        Args: Record<PropertyKey, never>
        Returns: boolean
      }
      manual_payment_quote: {
        Args: {
          p_book: Omit<
            Database["public"]["Tables"]["projects"]["Row"],
            Database["public"]["Tables"]["projects"]["ComputedFields"]
          >
          p_kind: string
          p_selections: Json
        }
        Returns: Json
      }
      move_book_stage: {
        Args: {
          p_book: string
          p_expected: Database["public"]["Enums"]["project_stage"]
          p_reason?: string
          p_target: Database["public"]["Enums"]["project_stage"]
        }
        Returns: undefined
      }
      pay_for_additional_services: {
        Args: {
          p_book_id: string
          p_card_brand: string
          p_card_last4: string
          p_checkout_id: string
          p_expected_total: number
          p_selections: Json
        }
        Returns: {
          additional_checkout_id: string | null
          amount: number
          card_brand: string
          card_last4: string
          created_at: string
          currency: string
          id: string
          owner_id: string
          payment_method: string
          project_id: string
          reference: string
          status: string
          test_mode: boolean
        }
        SetofOptions: {
          from: "*"
          to: "payments"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      pay_for_book: {
        Args: { _card_brand: string; _card_last4: string; _project_id: string }
        Returns: {
          additional_checkout_id: string | null
          amount: number
          card_brand: string
          card_last4: string
          created_at: string
          currency: string
          id: string
          owner_id: string
          payment_method: string
          project_id: string
          reference: string
          status: string
          test_mode: boolean
        }
        SetofOptions: {
          from: "*"
          to: "payments"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      owns_paystack_checkout: {
        Args: { p_book: string; p_intent: string; p_mode?: string }
        Returns: boolean
      }
      paystack_checkout_preview: { Args: { p_book: string; p_mode?: string }; Returns: Json }
      paystack_original_quote: { Args: { p_book: string }; Returns: Json }
      paystack_preview_enabled: {
        Args: Record<PropertyKey, never>
        Returns: boolean
      }
      publishing_file_write_allowed: {
        Args: {
          p_book: string
          p_owner?: string
          p_path: string
          p_upload: boolean
        }
        Returns: boolean
      }
      publishing_storage_write_allowed: {
        Args: { p_owner: string; p_path: string; p_upload: boolean }
        Returns: boolean
      }
      quote_additional_services: {
        Args: { p_book_id: string; p_selections: Json }
        Returns: {
          code: string
          name: string
          price: number
          pricing_type: string
          quantity: number
          tier: string
          unit_price: number
        }[]
      }
      remove_interviewee: {
        Args: { p_book: string; p_person: string }
        Returns: string
      }
      reopen_design_choices: {
        Args: { p_project_id: string }
        Returns: undefined
      }
      resolve_transcript_correction: {
        Args: {
          p_correction: string
          p_resolution: string
          p_updated_at: string
        }
        Returns: undefined
      }
      review_edited_manuscript: {
        Args: {
          book_id: string
          decision: string
          delivery_id: string
          note?: string
        }
        Returns: undefined
      }
      review_manual_payment: {
        Args: { p_approve: boolean; p_note: string; p_request: string }
        Returns: string
      }
      save_book_quote: {
        Args: { book_id: string | null; details: Json; services: Json }
        Returns: string
      }
      save_interviewee_form: {
        Args: {
          p_book: string
          p_name: string
          p_path: string
          p_person: string
          p_signed: boolean
        }
        Returns: string
      }
      set_book_print_rate: {
        Args: {
          p_book: string
          p_per_copy_minor: number
          p_per_page_minor: number
        }
        Returns: undefined
      }
      set_book_print_run: {
        Args: {
          p_book: string
          p_copies: number
          p_expected_unit_minor?: number
          p_pages?: number
        }
        Returns: undefined
      }
      set_design_favourite: {
        Args: {
          p_note?: string
          p_project_id: string
          p_sample_id: string
          p_selected: boolean
        }
        Returns: undefined
      }
      set_team_role: {
        Args: {
          p_email: string | null
          p_expected_role: Database["public"]["Enums"]["app_role"]
          p_role: Database["public"]["Enums"]["app_role"]
          p_user_id: string | null
        }
        Returns: undefined
      }
      start_paystack_checkout: {
        Args: {
          p_book: string
          p_kind: string
          p_mode?: string
          p_selections: Json
          p_total_minor: number
        }
        Returns: Json
      }
      submit_manual_payment: {
        Args: {
          p_amount: number
          p_book: string
          p_kind: string
          p_path: string
          p_reference: string
          p_selections: Json
        }
        Returns: string
      }
      transcript_has_open_correction: {
        Args: { p_transcript: string }
        Returns: boolean
      }
    }
    Enums: {
      app_role: "author" | "staff" | "admin"
      order_status: "quoted" | "paid" | "in_progress" | "delivered" | "approved"
      pricing_type: "per_word" | "per_hour" | "flat" | "quote" | "tiered"
      project_stage:
        | "draft"
        | "quoted"
        | "ordered"
        | "content"
        | "design"
        | "review"
        | "publishing"
        | "launched"
      source_type: "idea" | "manuscript" | "audio" | "monograph" | "interview"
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
      app_role: ["author", "staff", "admin"],
      order_status: ["quoted", "paid", "in_progress", "delivered", "approved"],
      pricing_type: ["per_word", "per_hour", "flat", "quote", "tiered"],
      project_stage: [
        "draft",
        "quoted",
        "ordered",
        "content",
        "design",
        "review",
        "publishing",
        "launched",
      ],
      source_type: ["idea", "manuscript", "audio", "monograph", "interview"],
    },
  },
} as const
