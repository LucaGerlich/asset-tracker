"use client";

import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ResponsiveContainer,
} from "recharts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

interface CostBreakdownChartProps {
  data: Array<{
    category: string;
    assets: number;
    accessories: number;
    consumables: number;
    licences: number;
  }>;
}

export default function CostBreakdownChart({ data }: CostBreakdownChartProps) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Cost Breakdown by Category</CardTitle>
      </CardHeader>
      <CardContent>
        <ResponsiveContainer width="100%" height={300}>
          <BarChart data={data}>
            <CartesianGrid strokeDasharray="3 3" />
            <XAxis dataKey="category" />
            <YAxis />
            <Tooltip />
            <Legend />
            <Bar
              dataKey="assets"
              stackId="a"
              fill="var(--chart-1)"
              name="Assets"
            />
            <Bar
              dataKey="accessories"
              stackId="a"
              fill="var(--chart-2)"
              name="Accessories"
            />
            <Bar
              dataKey="consumables"
              stackId="a"
              fill="var(--chart-3)"
              name="Consumables"
            />
            <Bar
              dataKey="licences"
              stackId="a"
              fill="var(--chart-4)"
              name="Licences"
            />
          </BarChart>
        </ResponsiveContainer>
      </CardContent>
    </Card>
  );
}
