-- Saved commands use the same stored command labels as jobs. Database
-- storage should not reject a valid later operation (for example vnStat)
-- after the request has passed the protocol and permission checks.
ALTER TABLE public.command_templates DROP CONSTRAINT command_templates_command_type_check,
    ADD CONSTRAINT command_templates_command_type_check CHECK (command_type IN (
        'shell_argv', 'shell_pty', 'shell_script', 'terminal_open',
        'config_read', 'runtime_config_sync', 'agent_update', 'agent_update_activate',
        'agent_update_rollback', 'agent_update_check', 'agent_stop', 'agent_restart',
        'file_pull', 'file_push', 'file_push_chunked', 'file_transfer_start',
        'file_transfer_chunk', 'file_transfer_commit', 'file_transfer_abort', 'file_transfer_download_start',
        'file_transfer_download_chunk', 'file_stat', 'file_list_dir', 'file_read_text',
        'file_mkdir', 'file_write_text', 'file_rename', 'file_delete',
        'file_chmod', 'file_chown', 'file_copy', 'file_download',
        'file_archive_tar', 'user_sessions', 'process_list', 'storage_inventory',
        'process_start', 'process_stop', 'process_restart', 'process_status',
        'process_logs', 'service_inventory', 'service_action', 'service_logs',
        'package_update_plan', 'package_update_apply', 'package_update_batch', 'backup',
        'restore', 'restore_rollback', 'network_status', 'network_interfaces',
        'network_traffic_import_vnstat', 'network_probe', 'network_speed_test', 'network_routing_status',
        'network_routing_apply'
    ));
