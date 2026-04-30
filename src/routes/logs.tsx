import { createFileRoute } from "@tanstack/react-router";
import { ProtectedRoute } from "@/components/ProtectedRoute";
import LogsPage from "@/pages/LogsPage";

export const Route = createFileRoute("/logs")({
  component: () => (
    <ProtectedRoute>
      <LogsPage />
    </ProtectedRoute>
  ),
});
