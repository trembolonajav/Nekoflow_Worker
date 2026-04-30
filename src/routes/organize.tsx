import { createFileRoute } from "@tanstack/react-router";
import { ProtectedRoute } from "@/components/ProtectedRoute";
import OrganizePage from "@/pages/Organize";

export const Route = createFileRoute("/organize")({
  component: () => (
    <ProtectedRoute>
      <OrganizePage />
    </ProtectedRoute>
  ),
});
