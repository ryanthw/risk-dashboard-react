import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import Dashboard from "@/pages/Dashboard";
import { LiveGate } from "@/live/gate";
import { usePortfolioStore } from "@/store/portfolio";

export { USER_ID, PUT_OCC, LIVE_TABLES, bookTables, liveRow } from "./liveData";

export function renderDashboard() {
  usePortfolioStore.setState({ activePortfolioId: "p1" });
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <LiveGate />
        <Dashboard />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}
