package com.asg.rocketflyiii.controllers;

import com.asg.rocketflyiii.access.WebAccess.Scope;
import com.asg.rocketflyiii.firefly.services.TransferDetectionService;
import java.time.LocalDate;
import java.util.List;
import org.springframework.format.annotation.DateTimeFormat;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestAttribute;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
public class TransferController {
    private final TransferDetectionService transfers;

    public TransferController(TransferDetectionService transfers) {
        this.transfers = transfers;
    }

    @GetMapping("/api/utilities/transfers")
    public List<TransferDetectionService.Suggestion> detect(
            @RequestAttribute Scope scope,
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate start,
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate end) {
        return transfers.detect(scope, start, end);
    }
}
