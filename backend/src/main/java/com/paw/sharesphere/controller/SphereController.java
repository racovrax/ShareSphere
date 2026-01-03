package com.paw.sharesphere.controller;

import com.paw.sharesphere.dto.*;
import com.paw.sharesphere.service.SphereService;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.*;

import java.util.List;

@RestController
@RequestMapping("/api/spheres")
@RequiredArgsConstructor
@CrossOrigin(origins = "http://localhost:4200", allowCredentials = "true")
public class SphereController {

    private final SphereService sphereService;

    @PostMapping
    public ResponseEntity<SphereResponseDto> createSphere(
            @Valid @RequestBody SphereDto dto,
            Authentication authentication
    ) {
        return ResponseEntity.ok(sphereService.createSphere(dto, authentication.getName()));
    }

    @GetMapping
    public ResponseEntity<List<SphereResponseDto>> getMySpheres(Authentication authentication) {
        return ResponseEntity.ok(sphereService.getUserSpheres(authentication.getName()));
    }

    @GetMapping("/{id}")
    public ResponseEntity<SphereDetailDto> getSphereById(
            @PathVariable Long id,
            Authentication authentication
    ) {
        return ResponseEntity.ok(sphereService.getSphereDetails(id, authentication.getName()));
    }

    // --- TICKET #24 ---
    @PostMapping("/{id}/invite")
    public ResponseEntity<Void> inviteUser(
            @PathVariable Long id,
            @Valid @RequestBody InviteRequestDto inviteDto,
            Authentication authentication
    ) {
        sphereService.inviteUser(id, authentication.getName(), inviteDto.email());
        return ResponseEntity.ok().build();
    }

    @PostMapping("/{id}/members")
    public ResponseEntity<Void> addMemberToSphere(
            @PathVariable Long id,
            @Valid @RequestBody AddMemberRequestDto addMemberDto,
            Authentication authentication
    ) {
        sphereService.addMemberToSphere(id, addMemberDto.userId(), authentication.getName());
        return ResponseEntity.ok().build();
    }
}